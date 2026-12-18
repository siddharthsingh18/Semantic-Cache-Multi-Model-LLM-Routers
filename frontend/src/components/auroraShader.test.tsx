import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuroraBackground } from "./AuroraBackground";
import { createAuroraShader, parseCssColor } from "./auroraShader";

function createFakeWebGlContext() {
  const listeners = new Map<string, Array<(e: Event) => void>>();
  const deleteBuffer = vi.fn();
  const deleteProgram = vi.fn();
  const fakeGl = {
    VERTEX_SHADER: 35633,
    FRAGMENT_SHADER: 35632,
    COMPILE_STATUS: 35713,
    LINK_STATUS: 35714,
    ARRAY_BUFFER: 34962,
    STATIC_DRAW: 35044,
    FLOAT: 5126,
    TRIANGLES: 4,
    createShader: vi.fn(() => ({})),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => ({})),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    deleteProgram,
    createBuffer: vi.fn(() => ({})),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    deleteBuffer,
    getAttribLocation: vi.fn(() => 0),
    useProgram: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    getUniformLocation: vi.fn(() => ({})),
    uniform1f: vi.fn(),
    uniform2f: vi.fn(),
    uniform3f: vi.fn(),
    viewport: vi.fn(),
    drawArrays: vi.fn(),
  } as unknown as WebGLRenderingContext;

  return { fakeGl, listeners, deleteBuffer, deleteProgram };
}

describe("auroraShader", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("parses CSS hex and rgb colors accurately", () => {
    expect(parseCssColor("#7c5cff", [0, 0, 0]).map((v) => Math.round(v * 255))).toEqual([
      124, 92, 255,
    ]);
    expect(parseCssColor("rgb(45, 212, 191)", [0, 0, 0]).map((v) => Math.round(v * 255))).toEqual([
      45, 212, 191,
    ]);
  });

  it("renders at 50% display scale, cleans up buffers, and handles webglcontextlost", () => {
    const { fakeGl, deleteBuffer, deleteProgram } = createFakeWebGlContext();
    const canvas = document.createElement("canvas");
    Object.defineProperty(canvas, "clientWidth", { value: 1000, configurable: true });
    Object.defineProperty(canvas, "clientHeight", { value: 600, configurable: true });
    Object.defineProperty(window, "devicePixelRatio", { value: 2, configurable: true });

    vi.spyOn(canvas, "getContext").mockReturnValue(fakeGl);
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
    const onLost = vi.fn();

    const handle = createAuroraShader(canvas, { onContextLost: onLost });
    expect(handle).not.toBeNull();
    // 1000 * (dpr=2 * 0.5) = 1000, height = 600 -> half display pixels at 2x DPR
    expect(canvas.width).toBe(1000);
    expect(canvas.height).toBe(600);

    canvas.dispatchEvent(new Event("webglcontextlost"));
    expect(onLost).toHaveBeenCalledTimes(1);

    handle?.destroy();
    expect(deleteBuffer).toHaveBeenCalledTimes(1);
    expect(deleteProgram).toHaveBeenCalledTimes(1);
  });

  it("falls back to CSS orbs on AuroraBackground if WebGL context is unavailable or lost", async () => {
    window.matchMedia = vi.fn().mockImplementation(() => ({
      matches: false,
      media: "",
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const { fakeGl } = createFakeWebGlContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(fakeGl);
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);

    render(<AuroraBackground />);
    const container = screen.getByTestId("aurora-background");

    await waitFor(() => {
      expect(container).toHaveAttribute("data-aurora-mode", "webgl");
    });

    const canvas = screen.getByTestId("aurora-shader-canvas");
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost"));
    });

    expect(container).toHaveAttribute("data-aurora-mode", "css-fallback");
    expect(screen.queryByTestId("aurora-shader-canvas")).not.toBeInTheDocument();
  });

  it("transfers rendering to an OffscreenCanvas Worker when supported", () => {
    const postSpy = vi.fn();
    const terminateSpy = vi.fn();
    window.matchMedia = vi.fn().mockImplementation(() => ({
      matches: false,
      media: "",
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    class FakeWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      postMessage(msg: unknown, transfer?: Transferable[]) {
        postSpy(msg, transfer);
      }
      terminate() {
        terminateSpy();
      }
    }
    vi.stubGlobal("Worker", FakeWorker);

    const canvas = document.createElement("canvas");
    const fakeOffscreen = { width: 100, height: 100 } as unknown as OffscreenCanvas;
    (
      canvas as HTMLCanvasElement & { transferControlToOffscreen?: () => OffscreenCanvas }
    ).transferControlToOffscreen = () => fakeOffscreen;

    const handle = createAuroraShader(canvas, { onContextLost: vi.fn() });
    expect(handle).not.toBeNull();
    expect(canvas.dataset.workerMode).toBe("offscreen");
    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: "init", canvas: fakeOffscreen }),
      [fakeOffscreen],
    );

    handle?.setResolutionScale(0.4);
    expect(postSpy).toHaveBeenCalledWith(expect.objectContaining({ type: "resize" }), undefined);

    handle?.destroy();
    expect(terminateSpy).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
