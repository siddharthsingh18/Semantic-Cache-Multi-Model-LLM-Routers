import { selectOrbQualityTier, type OrbQualityTier } from "../lib/orbMath";
import {
  createOrbWebGl2Pipeline,
  type OrbFrameUniforms,
  type OrbWebGl2Pipeline,
} from "./orbRenderer";

export type OrbWorkerInMsg =
  | {
      type: "init";
      canvas: OffscreenCanvas;
      width: number;
      height: number;
      tierOverride: "auto" | OrbQualityTier;
      saveData: boolean;
      uniforms: OrbFrameUniforms;
    }
  | { type: "draw"; uniforms: OrbFrameUniforms }
  | { type: "resize"; width: number; height: number; uniforms: OrbFrameUniforms }
  | { type: "tier"; tier: OrbQualityTier }
  | { type: "destroy" };

export type OrbWorkerOutMsg =
  | { type: "ready"; gpuRenderer: string; tier: OrbQualityTier; drawMs: number }
  | { type: "frame"; drawMs: number }
  | { type: "lost" }
  | { type: "restored"; drawMs: number };

let canvas: OffscreenCanvas | null = null;
let pipeline: OrbWebGl2Pipeline | null = null;
let lastW = 240;
let lastH = 240;
let lastTier: OrbQualityTier = "high";
let lastUniforms: OrbFrameUniforms | null = null;

function readGpuHint(gl: WebGL2RenderingContext): string {
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    if (!ext) return "";
    return String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? "");
  } catch {
    return "";
  }
}

function bootGl(
  tierOverride: "auto" | OrbQualityTier,
  saveData: boolean,
): { gpuRenderer: string } | null {
  if (!canvas) return null;
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    powerPreference: "low-power",
    preserveDrawingBuffer: false,
  });
  if (!gl) return null;
  const gpuRenderer = readGpuHint(gl);
  lastTier =
    tierOverride === "auto" ? selectOrbQualityTier({ gpuRenderer, saveData }) : tierOverride;
  pipeline = createOrbWebGl2Pipeline(gl, lastW, lastH, lastTier);
  return pipeline ? { gpuRenderer } : null;
}

self.onmessage = (ev: MessageEvent<OrbWorkerInMsg>) => {
  const msg = ev.data;
  if (msg.type === "init") {
    canvas = msg.canvas;
    lastW = msg.width;
    lastH = msg.height;
    lastUniforms = msg.uniforms;
    canvas.width = lastW;
    canvas.height = lastH;

    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      pipeline?.destroy();
      pipeline = null;
      self.postMessage({ type: "lost" } satisfies OrbWorkerOutMsg);
    });
    canvas.addEventListener("webglcontextrestored", () => {
      const booted = bootGl(lastTier, false);
      if (booted && pipeline && lastUniforms) {
        const drawMs = pipeline.draw(lastUniforms);
        self.postMessage({ type: "restored", drawMs } satisfies OrbWorkerOutMsg);
      }
    });

    const booted = bootGl(msg.tierOverride, msg.saveData);
    if (!booted || !pipeline) {
      self.postMessage({ type: "lost" } satisfies OrbWorkerOutMsg);
      return;
    }
    const drawMs = pipeline.draw(msg.uniforms);
    self.postMessage({
      type: "ready",
      gpuRenderer: booted.gpuRenderer,
      tier: lastTier,
      drawMs,
    } satisfies OrbWorkerOutMsg);
    return;
  }

  if (msg.type === "draw" && pipeline) {
    lastUniforms = msg.uniforms;
    const drawMs = pipeline.draw(msg.uniforms);
    self.postMessage({ type: "frame", drawMs } satisfies OrbWorkerOutMsg);
    return;
  }

  if (msg.type === "resize" && canvas) {
    lastW = msg.width;
    lastH = msg.height;
    lastUniforms = msg.uniforms;
    if (canvas.width !== lastW || canvas.height !== lastH) {
      canvas.width = lastW;
      canvas.height = lastH;
    }
    if (pipeline) {
      pipeline.resize(lastW, lastH);
      const drawMs = pipeline.draw(msg.uniforms);
      self.postMessage({ type: "frame", drawMs } satisfies OrbWorkerOutMsg);
    }
    return;
  }

  if (msg.type === "tier") {
    lastTier = msg.tier;
    pipeline?.setQualityTier(msg.tier);
    return;
  }

  if (msg.type === "destroy") {
    pipeline?.destroy();
    pipeline = null;
    canvas = null;
    lastUniforms = null;
  }
};
