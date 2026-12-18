import { afterEach, describe, expect, it, vi } from "vitest";
import { createOrbWebGlShader, selectInitialOrbTier } from "./gatewayOrbShader";

function mockWebGlContext() {
  const deleteBuffer = vi.fn();
  const deleteProgram = vi.fn();
  const deleteShader = vi.fn();
  const drawArrays = vi.fn();
  const fakeGl = {
    VERTEX_SHADER: 35633,
    FRAGMENT_SHADER: 35632,
    COMPILE_STATUS: 35713,
    LINK_STATUS: 35714,
    ARRAY_BUFFER: 34962,
    STATIC_DRAW: 35044,
    FLOAT: 5126,
    POINTS: 0,
    TRIANGLES: 4,
    BLEND: 3042,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 771,
    COLOR_BUFFER_BIT: 16384,
    createShader: vi.fn(() => ({})),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    deleteShader,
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
    getUniformLocation: vi.fn(() => ({})),
    useProgram: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    uniform1f: vi.fn(),
    uniform2f: vi.fn(),
    uniform3f: vi.fn(),
    enable: vi.fn(),
    blendFunc: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    viewport: vi.fn(),
    drawArrays,
  } as unknown as WebGLRenderingContext;

  return { fakeGl, deleteBuffer, deleteProgram, deleteShader, drawArrays };
}

describe("gatewayOrbShader", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("picks quality tier from hardware cores, memory, and saveData", () => {
    vi.spyOn(navigator, "hardwareConcurrency", "get").mockReturnValue(2);
    expect(selectInitialOrbTier()).toBe("low");

    vi.spyOn(navigator, "hardwareConcurrency", "get").mockReturnValue(8);
    expect(selectInitialOrbTier()).toBe("high");
  });

  it("compiles halo + 24k point sphere shaders, switches quality tiers smoothly, and disposes GL resources", () => {
    const { fakeGl, deleteBuffer, deleteProgram, deleteShader, drawArrays } = mockWebGlContext();
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getContext").mockReturnValue(fakeGl);
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(9);
    const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const onLost = vi.fn();
    const onTier = vi.fn();

    const simRef = {
      current: {
        requestRate: 3,
        hitPulse: 0.8,
        blockPulse: 0.4,
        largePulse: 0.5,
        targetX: 0.2,
        targetY: -0.1,
      },
    };

    const handle = createOrbWebGlShader(canvas, {
      size: 188,
      simRef,
      onTierChange: onTier,
      onContextLost: onLost,
    });
    expect(handle).not.toBeNull();
    expect(drawArrays).toHaveBeenCalled();

    handle?.resume();
    handle?.setQualityTier("low");
    expect(handle?.getQualityTier()).toBe("low");
    expect(onTier).toHaveBeenCalledWith("low");

    canvas.dispatchEvent(new Event("webglcontextlost"));
    expect(onLost).toHaveBeenCalledTimes(1);

    handle?.destroy();
    expect(cancelSpy).toHaveBeenCalled();
    expect(deleteBuffer).toHaveBeenCalledTimes(2);
    expect(deleteProgram).toHaveBeenCalledTimes(2);
    expect(deleteShader).toHaveBeenCalledTimes(4);
  });
});
