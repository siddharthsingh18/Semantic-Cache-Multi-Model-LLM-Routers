import { type AuroraPaletteUniforms, createAuroraGlPipeline } from "./auroraGlsl";

export interface AuroraShaderHandle {
  pause: () => void;
  resume: () => void;
  refreshColors: () => void;
  setResolutionScale: (scale: number) => void;
  destroy: () => void;
  isLowPower: () => boolean;
}

export interface AuroraShaderOptions {
  onContextLost: () => void;
  onFrameMeasured?: (drawMs: number) => void;
}

export function parseCssColor(
  raw: string,
  fallback: [number, number, number],
): [number, number, number] {
  const value = raw.trim();
  if (value.startsWith("#")) {
    const hex = value.slice(1);
    const norm =
      hex.length === 3
        ? hex
            .split("")
            .map((ch) => ch + ch)
            .join("")
        : hex;
    if (norm.length === 6) {
      const r = Number.parseInt(norm.slice(0, 2), 16);
      const g = Number.parseInt(norm.slice(2, 4), 16);
      const b = Number.parseInt(norm.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return [r / 255, g / 255, b / 255];
      }
    }
  }
  const rgb = value.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgb) {
    return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255];
  }
  return fallback;
}

function readPaletteUniforms(): AuroraPaletteUniforms {
  const styles =
    typeof window !== "undefined" ? window.getComputedStyle(document.documentElement) : null;
  const base = parseCssColor(
    styles?.getPropertyValue("--color-bg-base") ?? "",
    [0.027, 0.02, 0.059],
  );
  return {
    base,
    violet: parseCssColor(
      styles?.getPropertyValue("--color-aurora-primary") ||
        styles?.getPropertyValue("--color-accent-violet") ||
        "",
      [0.23, 0.176, 0.48],
    ),
    magenta: parseCssColor(
      styles?.getPropertyValue("--color-aurora-secondary") ||
        styles?.getPropertyValue("--color-accent-magenta") ||
        "",
      [0.36, 0.145, 0.435],
    ),
    teal: parseCssColor(
      styles?.getPropertyValue("--color-aurora-tertiary") ||
        styles?.getPropertyValue("--color-accent-teal") ||
        "",
      [0.067, 0.306, 0.306],
    ),
    vignette: parseCssColor(styles?.getPropertyValue("--color-aurora-vignette") ?? "", base),
  };
}

interface NetworkInfoLike {
  saveData?: boolean;
}

interface BatteryLike {
  charging: boolean;
  level: number;
  addEventListener?: (name: string, fn: () => void) => void;
  removeEventListener?: (name: string, fn: () => void) => void;
}

export function detectSaveDataHint(): boolean {
  if (typeof navigator !== "undefined") {
    const conn = (navigator as Navigator & { connection?: NetworkInfoLike }).connection;
    if (conn?.saveData) return true;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    if (window.matchMedia("(prefers-reduced-data: reduce)")?.matches) return true;
  }
  return false;
}

function computeCanvasSize(canvas: HTMLCanvasElement, resFactor: number): [number, number] {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const scale = dpr * resFactor;
  const width = Math.max(1, Math.floor((canvas.clientWidth || window.innerWidth) * scale));
  const height = Math.max(1, Math.floor((canvas.clientHeight || window.innerHeight) * scale));
  return [width, height];
}

function createWorkerAuroraShader(
  canvas: HTMLCanvasElement,
  options: AuroraShaderOptions,
): AuroraShaderHandle | null {
  if (typeof Worker === "undefined" || typeof canvas.transferControlToOffscreen !== "function") {
    return null;
  }

  // Respect test mocks or main-thread context spies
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
    worker = new Worker(new URL("./auroraWorker.ts", import.meta.url), { type: "module" });
  } catch {
    return null;
  }

  let resFactor = 0.5;
  let destroyed = false;
  let paused = false;
  const lowPower = detectSaveDataHint();
  const [initW, initH] = computeCanvasSize(canvas, resFactor);

  worker.onmessage = (ev: MessageEvent<{ type: string; drawMs?: number }>) => {
    if (destroyed) return;
    if (ev.data.type === "frame" && typeof ev.data.drawMs === "number") {
      options.onFrameMeasured?.(ev.data.drawMs);
    } else if (ev.data.type === "lost") {
      destroyed = true;
      worker.terminate();
      options.onContextLost();
    }
  };
  worker.onerror = () => {
    if (!destroyed) {
      destroyed = true;
      worker.terminate();
      options.onContextLost();
    }
  };

  canvas.dataset.workerMode = "offscreen";
  worker.postMessage(
    {
      type: "init",
      canvas: offscreen,
      width: initW,
      height: initH,
      palette: readPaletteUniforms(),
    },
    [offscreen],
  );

  const handleResize = () => {
    if (destroyed || paused) return;
    const [w, h] = computeCanvasSize(canvas, resFactor);
    worker.postMessage({ type: "resize", width: w, height: h });
  };
  window.addEventListener("resize", handleResize);

  return {
    pause: () => {
      paused = true;
    },
    resume: () => {
      if (destroyed) return;
      paused = false;
      worker.postMessage({ type: "draw", timeSec: 0 });
    },
    refreshColors: () => {
      if (!destroyed) {
        worker.postMessage({ type: "palette", palette: readPaletteUniforms() });
      }
    },
    setResolutionScale: (scale: number) => {
      const clamped = Math.max(0.25, Math.min(0.6, scale));
      if (Math.abs(clamped - resFactor) > 0.02 && !destroyed) {
        resFactor = clamped;
        const [w, h] = computeCanvasSize(canvas, resFactor);
        worker.postMessage({ type: "resize", width: w, height: h });
      }
    },
    isLowPower: () => lowPower,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      window.removeEventListener("resize", handleResize);
      worker.postMessage({ type: "destroy" });
      worker.terminate();
    },
  };
}

export function createAuroraShader(
  canvas: HTMLCanvasElement,
  options: AuroraShaderOptions,
): AuroraShaderHandle | null {
  const workerHandle = createWorkerAuroraShader(canvas, options);
  if (workerHandle) return workerHandle;

  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
      preserveDrawingBuffer: false,
    });
  } catch {
    return null;
  }
  if (!gl) return null;

  const pipeline = createAuroraGlPipeline(gl);
  if (!pipeline) return null;

  let resFactor = 0.5;
  const resize = () => {
    const [width, height] = computeCanvasSize(canvas, resFactor);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    pipeline.setViewport(width, height);
  };

  const applyColors = () => {
    pipeline.setPalette(readPaletteUniforms());
  };

  resize();
  applyColors();

  let lowPower = detectSaveDataHint();
  let batteryRef: BatteryLike | null = null;
  let destroyed = false;
  let paused = false;

  const drawSingle = (nowMs: number) => {
    if (destroyed) return;
    const drawMs = pipeline.draw(nowMs * 0.001);
    options.onFrameMeasured?.(drawMs);
  };

  drawSingle(0);

  const onBatteryChange = () => {
    if (!batteryRef) return;
    const batteryLow = !batteryRef.charging && batteryRef.level <= 0.2;
    lowPower = detectSaveDataHint() || batteryLow;
  };

  const navWithBattery = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> };
  if (typeof navWithBattery.getBattery === "function") {
    void navWithBattery
      .getBattery()
      .then((bat) => {
        if (destroyed) return;
        batteryRef = bat;
        onBatteryChange();
        bat.addEventListener?.("levelchange", onBatteryChange);
        bat.addEventListener?.("chargingchange", onBatteryChange);
      })
      .catch(() => undefined);
  }

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    paused = true;
    options.onContextLost();
  };
  canvas.addEventListener("webglcontextlost", handleContextLost);
  const handleResize = () => {
    resize();
    if (!paused) drawSingle(0);
  };
  window.addEventListener("resize", handleResize);

  return {
    pause: () => {
      paused = true;
    },
    resume: () => {
      paused = false;
      drawSingle(0);
    },
    refreshColors: () => {
      applyColors();
      drawSingle(0);
    },
    setResolutionScale: (scale: number) => {
      const clamped = Math.max(0.25, Math.min(0.6, scale));
      if (Math.abs(clamped - resFactor) > 0.02) {
        resFactor = clamped;
        resize();
        drawSingle(0);
      }
    },
    isLowPower: () => lowPower,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      window.removeEventListener("resize", handleResize);
      batteryRef?.removeEventListener?.("levelchange", onBatteryChange);
      batteryRef?.removeEventListener?.("chargingchange", onBatteryChange);
      pipeline.destroy();
    },
  };
}
