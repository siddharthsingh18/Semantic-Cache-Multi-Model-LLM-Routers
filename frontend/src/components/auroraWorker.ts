import {
  type AuroraPaletteUniforms,
  type CompiledAuroraPipeline,
  createAuroraGlPipeline,
} from "./auroraGlsl";

type WorkerMsg =
  | {
      type: "init";
      canvas: OffscreenCanvas;
      width: number;
      height: number;
      palette: AuroraPaletteUniforms;
    }
  | { type: "palette"; palette: AuroraPaletteUniforms }
  | { type: "resize"; width: number; height: number }
  | { type: "draw"; timeSec: number }
  | { type: "destroy" };

let offscreenCanvas: OffscreenCanvas | null = null;
let pipeline: CompiledAuroraPipeline | null = null;

function drawAndReport(timeSec: number): void {
  if (!pipeline) return;
  const drawMs = pipeline.draw(timeSec);
  self.postMessage({ type: "frame", drawMs });
}

self.onmessage = (event: MessageEvent<WorkerMsg>) => {
  const msg = event.data;
  if (msg.type === "init") {
    offscreenCanvas = msg.canvas;
    offscreenCanvas.width = msg.width;
    offscreenCanvas.height = msg.height;

    const gl = offscreenCanvas.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
      preserveDrawingBuffer: false,
    });

    if (!gl) {
      self.postMessage({ type: "lost" });
      return;
    }

    offscreenCanvas.addEventListener("webglcontextlost", (ev) => {
      ev.preventDefault();
      self.postMessage({ type: "lost" });
    });

    pipeline = createAuroraGlPipeline(gl);
    if (!pipeline) {
      self.postMessage({ type: "lost" });
      return;
    }

    pipeline.setViewport(msg.width, msg.height);
    pipeline.setPalette(msg.palette);
    drawAndReport(0);
    return;
  }

  if (msg.type === "palette" && pipeline) {
    pipeline.setPalette(msg.palette);
    drawAndReport(0);
    return;
  }

  if (msg.type === "resize" && offscreenCanvas && pipeline) {
    if (offscreenCanvas.width !== msg.width || offscreenCanvas.height !== msg.height) {
      offscreenCanvas.width = msg.width;
      offscreenCanvas.height = msg.height;
    }
    pipeline.setViewport(msg.width, msg.height);
    drawAndReport(0);
    return;
  }

  if (msg.type === "draw") {
    drawAndReport(msg.timeSec);
    return;
  }

  if (msg.type === "destroy") {
    pipeline?.destroy();
    pipeline = null;
    offscreenCanvas = null;
    self.close();
  }
};
