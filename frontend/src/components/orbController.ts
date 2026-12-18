import { selectOrbQualityTier, type OrbPreset, type OrbQualityTier } from "../lib/orbMath";
import {
  createOrbWebGl2Pipeline,
  type OrbFrameUniforms,
  type OrbPaletteUniforms,
  type OrbWebGl2Pipeline,
  type Vec3Tuple,
} from "./orbRenderer";
import type { OrbWorkerInMsg, OrbWorkerOutMsg } from "./orbWorker";

export function parseCssToUnitRgb(raw: string, fallback: Vec3Tuple): Vec3Tuple {
  const s = raw.trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(s);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(s);
  if (rgb) {
    return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255];
  }
  return fallback;
}

export function readOrbPaletteFromTokens(presetPalette: OrbPreset["palette"]): OrbPaletteUniforms {
  if (typeof document === "undefined") {
    return {
      violet: parseCssToUnitRgb(presetPalette.violet, [0.541, 0.361, 1]),
      magenta: parseCssToUnitRgb(presetPalette.magenta, [0.851, 0.275, 0.937]),
      teal: parseCssToUnitRgb(presetPalette.teal, [0.176, 0.831, 0.749]),
      indigo: parseCssToUnitRgb(presetPalette.indigo, [0.357, 0.424, 1]),
      amber: parseCssToUnitRgb(presetPalette.amber, [0.984, 0.749, 0.141]),
    };
  }
  const cs = getComputedStyle(document.documentElement);
  return {
    violet: parseCssToUnitRgb(
      cs.getPropertyValue("--p-violet-500") || presetPalette.violet,
      [0.541, 0.361, 1],
    ),
    magenta: parseCssToUnitRgb(
      cs.getPropertyValue("--p-magenta-500") || presetPalette.magenta,
      [0.851, 0.275, 0.937],
    ),
    teal: parseCssToUnitRgb(
      cs.getPropertyValue("--color-tier-cache") || presetPalette.teal,
      [0.176, 0.831, 0.749],
    ),
    indigo: parseCssToUnitRgb(
      cs.getPropertyValue("--p-indigo-500") || presetPalette.indigo,
      [0.357, 0.424, 1],
    ),
    amber: parseCssToUnitRgb(
      cs.getPropertyValue("--color-status-guard") || presetPalette.amber,
      [0.984, 0.749, 0.141],
    ),
  };
}

const staticFrameCache = new Map<string, string>();

/** Render and cache one high-quality static frame from the WebGL2 shader. */
export function captureStaticOrbImage(
  cacheKey: string,
  sizePx: number,
  uniforms: OrbFrameUniforms,
  tier: OrbQualityTier = "medium",
): string | null {
  const fullKey = `${cacheKey}:${String(sizePx)}`;
  const hit = staticFrameCache.get(fullKey);
  if (hit) return hit;
  if (typeof document === "undefined") return null;

  try {
    const c = document.createElement("canvas");
    c.width = sizePx;
    c.height = sizePx;
    const gl = c.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
    });
    if (!gl) return null;
    const pipeline = createOrbWebGl2Pipeline(gl, sizePx, sizePx, tier);
    if (!pipeline) return null;
    pipeline.draw(uniforms);
    const dataUrl = c.toDataURL("image/png");
    pipeline.destroy();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    if (dataUrl && dataUrl.startsWith("data:image/png")) {
      staticFrameCache.set(fullKey, dataUrl);
      return dataUrl;
    }
    return null;
  } catch {
    return null;
  }
}

export interface OrbControllerHandle {
  draw: (uniforms: OrbFrameUniforms) => void;
  resize: (widthPx: number, heightPx: number, uniforms: OrbFrameUniforms) => void;
  setQualityTier: (tier: OrbQualityTier) => void;
  getQualityTier: () => OrbQualityTier;
  isWorkerBacked: () => boolean;
  destroy: () => void;
}

export interface OrbControllerOptions {
  widthPx: number;
  heightPx: number;
  initialTier: OrbQualityTier;
  tierOverride: "auto" | OrbQualityTier;
  saveData: boolean;
  preferWorker?: boolean;
  initialUniforms: OrbFrameUniforms;
  onTierChange?: (tier: OrbQualityTier) => void;
  onGpuDetected?: (gpuRenderer: string) => void;
  onFrameTime?: (drawMs: number) => void;
  onContextLost: () => void;
  onContextRestored?: () => void;
  onWorkerFallback?: () => void;
}

export function createOrbController(
  canvas: HTMLCanvasElement,
  opts: OrbControllerOptions,
): OrbControllerHandle | null {
  let destroyed = false;
  let currentTier: OrbQualityTier = opts.initialTier;
  let lastUniforms = opts.initialUniforms;
  let worker: Worker | null = null;
  let workerReady = false;
  let gl: WebGL2RenderingContext | null = null;
  let pipeline: OrbWebGl2Pipeline | null = null;

  const canWorker =
    opts.preferWorker !== false &&
    typeof Worker !== "undefined" &&
    typeof canvas.transferControlToOffscreen === "function";

  if (canWorker) {
    try {
      const offscreen = canvas.transferControlToOffscreen();
      worker = new Worker(new URL("./orbWorker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (ev: MessageEvent<OrbWorkerOutMsg>) => {
        if (destroyed) return;
        const m = ev.data;
        if (m.type === "ready") {
          workerReady = true;
          currentTier = m.tier;
          opts.onGpuDetected?.(m.gpuRenderer);
          opts.onTierChange?.(m.tier);
          opts.onFrameTime?.(m.drawMs);
        } else if (m.type === "frame") {
          opts.onFrameTime?.(m.drawMs);
        } else if (m.type === "lost") {
          if (!workerReady && opts.onWorkerFallback) {
            opts.onWorkerFallback();
          } else {
            opts.onContextLost();
          }
        } else if (m.type === "restored") {
          opts.onFrameTime?.(m.drawMs);
          opts.onContextRestored?.();
        }
      };
      worker.onerror = () => {
        if (!destroyed && !workerReady && opts.onWorkerFallback) {
          opts.onWorkerFallback();
        } else if (!destroyed) {
          opts.onContextLost();
        }
      };
      worker.postMessage(
        {
          type: "init",
          canvas: offscreen,
          width: opts.widthPx,
          height: opts.heightPx,
          tierOverride: opts.tierOverride,
          saveData: opts.saveData,
          uniforms: opts.initialUniforms,
        } satisfies OrbWorkerInMsg,
        [offscreen],
      );

      return {
        draw: (uniforms) => {
          lastUniforms = uniforms;
          worker?.postMessage({ type: "draw", uniforms } satisfies OrbWorkerInMsg);
        },
        resize: (w, h, uniforms) => {
          lastUniforms = uniforms;
          worker?.postMessage({
            type: "resize",
            width: w,
            height: h,
            uniforms,
          } satisfies OrbWorkerInMsg);
        },
        setQualityTier: (tier) => {
          if (currentTier === tier) return;
          currentTier = tier;
          worker?.postMessage({ type: "tier", tier } satisfies OrbWorkerInMsg);
          opts.onTierChange?.(tier);
        },
        getQualityTier: () => currentTier,
        isWorkerBacked: () => true,
        destroy: () => {
          destroyed = true;
          if (worker) {
            worker.onmessage = null;
            worker.onerror = null;
            worker.postMessage({ type: "destroy" } satisfies OrbWorkerInMsg);
            worker.terminate();
            worker = null;
          }
        },
      };
    } catch {
      worker?.terminate();
      worker = null;
    }
  }

  // Main-thread WebGL2 fallback path
  const bootMain = (): boolean => {
    gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      powerPreference: "low-power",
      preserveDrawingBuffer: false,
    });
    if (!gl) return false;
    if (opts.tierOverride === "auto") {
      try {
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        const gpuRenderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? "") : "";
        opts.onGpuDetected?.(gpuRenderer);
        const refined = selectOrbQualityTier({ gpuRenderer, saveData: opts.saveData });
        if (refined !== currentTier) {
          currentTier = refined;
          opts.onTierChange?.(refined);
        }
      } catch {
        // Ignore debug renderer restrictions
      }
    }
    pipeline = createOrbWebGl2Pipeline(gl, opts.widthPx, opts.heightPx, currentTier);
    if (!pipeline) return false;
    const ms = pipeline.draw(lastUniforms);
    opts.onFrameTime?.(ms);
    return true;
  };

  if (!bootMain()) return null;

  const onLost = (ev: Event) => {
    ev.preventDefault();
    pipeline?.destroy();
    pipeline = null;
    opts.onContextLost();
  };
  const onRestored = () => {
    if (destroyed) return;
    if (bootMain()) {
      opts.onContextRestored?.();
    }
  };
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  return {
    draw: (uniforms) => {
      lastUniforms = uniforms;
      if (!pipeline) return;
      const ms = pipeline.draw(uniforms);
      opts.onFrameTime?.(ms);
    },
    resize: (w, h, uniforms) => {
      lastUniforms = uniforms;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      if (!pipeline) return;
      pipeline.resize(w, h);
      const ms = pipeline.draw(uniforms);
      opts.onFrameTime?.(ms);
    },
    setQualityTier: (tier) => {
      if (currentTier === tier) return;
      currentTier = tier;
      pipeline?.setQualityTier(tier);
      opts.onTierChange?.(tier);
    },
    getQualityTier: () => pipeline?.getQualityTier() ?? currentTier,
    isWorkerBacked: () => false,
    destroy: () => {
      destroyed = true;
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      pipeline?.destroy();
      pipeline = null;
      gl = null;
    },
  };
}
