import {
  createPrismWebGlPipeline,
  type PrismFrameUniforms,
  type PrismPaletteUniforms,
  type PrismQualityTier,
  type PrismWebGlPipeline,
} from "./prismRenderer";

type PrismWorkerMsg =
  | {
      type: "init";
      canvas: OffscreenCanvas;
      width: number;
      height: number;
      palette: PrismPaletteUniforms;
      tier: PrismQualityTier;
      uniforms: PrismFrameUniforms;
    }
  | { type: "draw"; uniforms: PrismFrameUniforms }
  | { type: "resize"; width: number; height: number; uniforms: PrismFrameUniforms }
  | { type: "tier"; tier: PrismQualityTier }
  | { type: "palette"; palette: PrismPaletteUniforms; uniforms: PrismFrameUniforms }
  | { type: "destroy" };

let canvas: OffscreenCanvas | null = null;
let pipeline: PrismWebGlPipeline | null = null;
let lastWidth = 220;
let lastHeight = 160;
let lastPalette: PrismPaletteUniforms | null = null;
let lastTier: PrismQualityTier = "high";
let lastUniforms: PrismFrameUniforms | null = null;

function bootGl(): boolean {
  if (!canvas || !lastPalette) return false;
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: true,
    depth: true,
    stencil: false,
    powerPreference: "low-power",
    preserveDrawingBuffer: false,
  });
  if (!gl) return false;
  pipeline = createPrismWebGlPipeline(gl, lastWidth, lastHeight, lastPalette, lastTier);
  return pipeline !== null;
}

self.onmessage = (ev: MessageEvent<PrismWorkerMsg>) => {
  const msg = ev.data;
  if (msg.type === "init") {
    canvas = msg.canvas;
    lastWidth = msg.width;
    lastHeight = msg.height;
    lastPalette = msg.palette;
    lastTier = msg.tier;
    lastUniforms = msg.uniforms;
    canvas.width = lastWidth;
    canvas.height = lastHeight;

    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      pipeline?.destroy();
      pipeline = null;
      self.postMessage({ type: "lost" });
    });

    canvas.addEventListener("webglcontextrestored", () => {
      if (bootGl() && lastUniforms && pipeline) {
        const ms = pipeline.draw(lastUniforms);
        self.postMessage({ type: "restored", drawMs: ms });
      }
    });

    if (!bootGl() || !pipeline) {
      self.postMessage({ type: "lost" });
      return;
    }

    const drawMs = pipeline.draw(msg.uniforms);
    self.postMessage({ type: "frame", drawMs });
    return;
  }

  if (msg.type === "draw" && pipeline) {
    lastUniforms = msg.uniforms;
    const drawMs = pipeline.draw(msg.uniforms);
    self.postMessage({ type: "frame", drawMs });
    return;
  }

  if (msg.type === "resize" && canvas) {
    lastWidth = msg.width;
    lastHeight = msg.height;
    lastUniforms = msg.uniforms;
    if (canvas.width !== lastWidth || canvas.height !== lastHeight) {
      canvas.width = lastWidth;
      canvas.height = lastHeight;
    }
    if (pipeline) {
      pipeline.setViewport(lastWidth, lastHeight);
      const drawMs = pipeline.draw(msg.uniforms);
      self.postMessage({ type: "frame", drawMs });
    }
    return;
  }

  if (msg.type === "tier") {
    lastTier = msg.tier;
    pipeline?.setQualityTier(msg.tier);
    return;
  }

  if (msg.type === "palette") {
    lastPalette = msg.palette;
    lastUniforms = msg.uniforms;
    if (pipeline) {
      pipeline.setPalette(msg.palette);
      const drawMs = pipeline.draw(msg.uniforms);
      self.postMessage({ type: "frame", drawMs });
    }
    return;
  }

  if (msg.type === "destroy") {
    pipeline?.destroy();
    pipeline = null;
    canvas = null;
    self.close();
  }
};
