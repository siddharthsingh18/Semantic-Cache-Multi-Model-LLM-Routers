import { parseCssColor } from "./auroraShader";
import {
  createPrismWebGlPipeline,
  type PrismFrameUniforms,
  type PrismPaletteUniforms,
  type PrismQualityTier,
  type PrismWebGlPipeline,
  selectInitialPrismTier,
} from "./prismRenderer";

export type { PrismFrameUniforms, PrismPaletteUniforms, PrismQualityTier };

export interface PrismControllerOptions {
  logicalWidth: number;
  logicalHeight: number;
  dprScale?: number;
  tierCap?: PrismQualityTier;
  initialUniforms: PrismFrameUniforms;
  onTierChange?: (tier: PrismQualityTier) => void;
  onContextLost: () => void;
  onContextRestored?: () => void;
  onFrameMeasured?: (drawMs: number) => void;
}

export interface PrismControllerHandle {
  draw: (uniforms: PrismFrameUniforms) => void;
  resize: (
    logicalWidth: number,
    logicalHeight: number,
    dprScale: number,
    uniforms: PrismFrameUniforms,
  ) => void;
  refreshColors: (uniforms: PrismFrameUniforms) => void;
  setQualityTier: (tier: PrismQualityTier) => void;
  getQualityTier: () => PrismQualityTier;
  getMode: () => "worker-webgl" | "main-webgl";
  destroy: () => void;
}

export function readPrismPalette(): PrismPaletteUniforms {
  const styles =
    typeof window !== "undefined" ? window.getComputedStyle(document.documentElement) : null;
  return {
    base: parseCssColor(
      styles?.getPropertyValue("--color-bg-surface") ?? "",
      [0.047, 0.035, 0.094],
    ),
    teal: parseCssColor(
      styles?.getPropertyValue("--color-tier-cache") ?? "",
      [0.176, 0.831, 0.749],
    ),
    violet: parseCssColor(
      styles?.getPropertyValue("--color-tier-small") ?? "",
      [0.486, 0.361, 1.0],
    ),
    indigo: parseCssColor(
      styles?.getPropertyValue("--color-tier-large") ?? "",
      [0.612, 0.58, 0.722],
    ),
    amber: parseCssColor(
      styles?.getPropertyValue("--color-status-guard") ?? "",
      [0.984, 0.749, 0.141],
    ),
    rose: parseCssColor(
      styles?.getPropertyValue("--color-status-danger") ?? "",
      [0.984, 0.443, 0.522],
    ),
  };
}

function scaledPixels(w: number, h: number, dprScale: number): [number, number] {
  const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
  const eff = dpr * Math.max(0.5, Math.min(1, dprScale));
  return [Math.max(2, Math.round(w * eff)), Math.max(2, Math.round(h * eff))];
}

function createWorkerPrismController(
  canvas: HTMLCanvasElement,
  options: PrismControllerOptions,
): PrismControllerHandle | null {
  if (typeof Worker === "undefined" || typeof canvas.transferControlToOffscreen !== "function") {
    return null;
  }
  const instGetCtx: unknown = Reflect.get(canvas, "getContext");
  const protoGetCtx: unknown = Reflect.get(HTMLCanvasElement.prototype, "getContext");
  if (
    (instGetCtx !== null && typeof instGetCtx === "function" && "mock" in instGetCtx) ||
    (protoGetCtx !== null && typeof protoGetCtx === "function" && "mock" in protoGetCtx)
  ) {
    return null;
  }

  let offscreen: OffscreenCanvas;
  let worker: Worker;
  try {
    offscreen = canvas.transferControlToOffscreen();
    worker = new Worker(new URL("./prismWorker.ts", import.meta.url), { type: "module" });
  } catch {
    return null;
  }

  let tier: PrismQualityTier = selectInitialPrismTier(options.tierCap ?? "high");
  let destroyed = false;
  const [pw, ph] = scaledPixels(options.logicalWidth, options.logicalHeight, options.dprScale ?? 1);

  worker.onmessage = (ev: MessageEvent<{ type: string; drawMs?: number }>) => {
    if (destroyed) return;
    if (ev.data.type === "frame" && typeof ev.data.drawMs === "number") {
      options.onFrameMeasured?.(ev.data.drawMs);
    } else if (ev.data.type === "lost") {
      options.onContextLost();
    } else if (ev.data.type === "restored") {
      if (typeof ev.data.drawMs === "number") options.onFrameMeasured?.(ev.data.drawMs);
      options.onContextRestored?.();
    }
  };
  worker.onerror = () => {
    if (!destroyed) options.onContextLost();
  };

  worker.postMessage(
    {
      type: "init",
      canvas: offscreen,
      width: pw,
      height: ph,
      palette: readPrismPalette(),
      tier,
      uniforms: options.initialUniforms,
    },
    [offscreen],
  );

  return {
    draw: (uniforms) => {
      if (!destroyed) worker.postMessage({ type: "draw", uniforms });
    },
    resize: (lw, lh, dprScale, uniforms) => {
      if (destroyed) return;
      const [w, h] = scaledPixels(lw, lh, dprScale);
      worker.postMessage({ type: "resize", width: w, height: h, uniforms });
    },
    refreshColors: (uniforms) => {
      if (!destroyed) {
        worker.postMessage({ type: "palette", palette: readPrismPalette(), uniforms });
      }
    },
    setQualityTier: (next) => {
      if (tier === next) return;
      tier = next;
      options.onTierChange?.(next);
      if (!destroyed) worker.postMessage({ type: "tier", tier: next });
    },
    getQualityTier: () => tier,
    getMode: () => "worker-webgl",
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      worker.postMessage({ type: "destroy" });
      worker.terminate();
    },
  };
}

export function createPrismController(
  canvas: HTMLCanvasElement,
  options: PrismControllerOptions,
): PrismControllerHandle | null {
  const workerHandle = createWorkerPrismController(canvas, options);
  if (workerHandle) return workerHandle;

  const bootGl = (): [WebGLRenderingContext, PrismWebGlPipeline] | null => {
    let gl: WebGLRenderingContext | null = null;
    try {
      gl = canvas.getContext("webgl", {
        alpha: false,
        antialias: true,
        depth: true,
        stencil: false,
        powerPreference: "low-power",
        preserveDrawingBuffer: false,
      });
    } catch {
      return null;
    }
    if (!gl) return null;
    const [w, h] = scaledPixels(options.logicalWidth, options.logicalHeight, options.dprScale ?? 1);
    canvas.width = w;
    canvas.height = h;
    const pipe = createPrismWebGlPipeline(gl, w, h, readPrismPalette(), tier);
    if (!pipe) return null;
    return [gl, pipe];
  };

  let tier: PrismQualityTier = selectInitialPrismTier(options.tierCap ?? "high");
  let active = bootGl();
  if (!active) return null;

  let destroyed = false;
  let lastUniforms = options.initialUniforms;
  const initMs = active[1].draw(lastUniforms);
  options.onFrameMeasured?.(initMs);

  const onLost = (ev: Event) => {
    ev.preventDefault();
    active?.[1].destroy();
    active = null;
    options.onContextLost();
  };
  const onRestored = () => {
    if (destroyed) return;
    active = bootGl();
    if (active) {
      const ms = active[1].draw(lastUniforms);
      options.onFrameMeasured?.(ms);
      options.onContextRestored?.();
    }
  };

  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  return {
    draw: (uniforms) => {
      if (destroyed || !active) return;
      lastUniforms = uniforms;
      const ms = active[1].draw(uniforms);
      options.onFrameMeasured?.(ms);
    },
    resize: (lw, lh, dprScale, uniforms) => {
      if (destroyed || !active) return;
      lastUniforms = uniforms;
      const [w, h] = scaledPixels(lw, lh, dprScale);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      active[1].setViewport(w, h);
      const ms = active[1].draw(uniforms);
      options.onFrameMeasured?.(ms);
    },
    refreshColors: (uniforms) => {
      if (destroyed || !active) return;
      lastUniforms = uniforms;
      active[1].setPalette(readPrismPalette());
      const ms = active[1].draw(uniforms);
      options.onFrameMeasured?.(ms);
    },
    setQualityTier: (next) => {
      if (tier === next) return;
      tier = next;
      active?.[1].setQualityTier(next);
      options.onTierChange?.(next);
    },
    getQualityTier: () => tier,
    getMode: () => "main-webgl",
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      active?.[1].destroy();
      active = null;
    },
  };
}
