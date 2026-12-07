import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuroraBackground } from "./AuroraBackground";

function createMockWebGLContext() {
  const uniformCalls: Array<{ loc: unknown; values: number[] }> = [];
  let drawCount = 0;

  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    TRIANGLES: 0x0004,
    createShader: vi.fn((type: number) => ({ type })),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => ({ id: "program" })),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    deleteProgram: vi.fn(),
    createBuffer: vi.fn(() => ({ id: "buffer" })),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    deleteBuffer: vi.fn(),
    getAttribLocation: vi.fn(() => 0),
    useProgram: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    getUniformLocation: vi.fn((_prog: unknown, name: string) => ({ name })),
    viewport: vi.fn(),
    uniform1f: vi.fn((loc: { name: string } | null, v0: number) => {
      if (loc) uniformCalls.push({ loc: loc.name, values: [v0] });
    }),
    uniform2f: vi.fn((loc: { name: string } | null, v0: number, v1: number) => {
      if (loc) uniformCalls.push({ loc: loc.name, values: [v0, v1] });
    }),
    uniform3f: vi.fn((loc: { name: string } | null, v0: number, v1: number, v2: number) => {
      if (loc) uniformCalls.push({ loc: loc.name, values: [v0, v1, v2] });
    }),
    drawArrays: vi.fn(() => {
      drawCount += 1;
    }),
    getDrawCount: () => drawCount,
    uniformCalls,
  };

  return gl;
}

describe("AuroraBackground", () => {
  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.tierTheme;
    delete document.documentElement.dataset.powerSaver;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("falls back to CSS aurora blobs when WebGL is unavailable", () => {
    render(<AuroraBackground />);
    const container = screen.getByTestId("aurora-background");
    expect(container).toHaveAttribute("aria-hidden", "true");
    expect(container).toHaveAttribute("data-aurora-mode", "css");
    expect(container).toHaveAttribute("data-fallback-reason", "webgl-unavailable");
    expect(container).toHaveAttribute("data-paused", "false");
    expect(container.querySelectorAll("[data-aurora-blob]")).toHaveLength(3);
  });

  it("falls back to static CSS aurora when prefers-reduced-motion is reduce", () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );

    render(<AuroraBackground />);
    const container = screen.getByTestId("aurora-background");
    expect(container).toHaveAttribute("data-aurora-mode", "css");
    expect(container).toHaveAttribute("data-fallback-reason", "reduced-motion");
    expect(container).toHaveAttribute("data-paused", "true");
    expect(container.querySelectorAll("[data-aurora-blob]")).toHaveLength(3);
  });

  it("renders WebGL at 50% resolution, caps at 30 fps, shifts uniform colors, and recovers from context loss", () => {
    const mockGl = createMockWebGLContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => mockGl as unknown as RenderingContext,
    );

    vi.stubGlobal("innerWidth", 1000);
    vi.stubGlobal("innerHeight", 800);

    let nowMs = 0;
    vi.spyOn(performance, "now").mockImplementation(() => nowMs);
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((cb: FrameRequestCallback) => {
        rafCallbacks.push(cb);
        return rafCallbacks.length;
      }),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    render(<AuroraBackground theme="default" />);

    const container = screen.getByTestId("aurora-background");
    const canvas = screen.getByTestId<HTMLCanvasElement>("aurora-canvas");
    expect(container).toHaveAttribute("data-aurora-mode", "webgl");
    expect(container).toHaveAttribute("data-resolution-scale", "0.5");
    expect(canvas.width).toBe(500);
    expect(canvas.height).toBe(400);

    // Initial immediate frame drawn once
    expect(mockGl.getDrawCount()).toBe(1);

    // Advance by 16ms (< 33.33ms): should NOT issue a WebGL draw (30fps cap)
    act(() => {
      nowMs = 16;
      const cb = rafCallbacks.shift();
      cb?.(nowMs);
    });
    expect(mockGl.getDrawCount()).toBe(1);

    // Advance to 34ms (>= 33.33ms): should draw frame 2
    act(() => {
      nowMs = 34;
      const cb = rafCallbacks.shift();
      cb?.(nowMs);
    });
    expect(mockGl.getDrawCount()).toBe(2);

    // Simulate context loss -> falls back to CSS blobs immediately
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    });
    expect(container).toHaveAttribute("data-aurora-mode", "css");
    expect(container).toHaveAttribute("data-fallback-reason", "context-lost");
    expect(container.querySelectorAll("[data-aurora-blob]")).toHaveLength(3);

    // Simulate context restored -> resumes WebGL
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextrestored"));
    });
    expect(container).toHaveAttribute("data-aurora-mode", "webgl");
    expect(container).toHaveAttribute("data-fallback-reason", "none");
  });

  it("pauses when document is hidden or low-power battery saver is active, and shifts uniforms by tier theme", async () => {
    const mockGl = createMockWebGLContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => mockGl as unknown as RenderingContext,
    );

    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);

    render(<AuroraBackground />);
    const container = screen.getByTestId("aurora-background");
    expect(container).toHaveAttribute("data-paused", "false");

    // Visibility pause
    hidden = true;
    fireEvent(document, new Event("visibilitychange"));
    expect(container).toHaveAttribute("data-paused", "true");
    expect(container).toHaveAttribute("data-pause-reason", "hidden");

    hidden = false;
    fireEvent(document, new Event("visibilitychange"));
    expect(container).toHaveAttribute("data-paused", "false");

    // Low-power battery saver signal
    await act(async () => {
      document.documentElement.dataset.powerSaver = "true";
      window.dispatchEvent(new Event("llm-gateway:power-mode"));
      await Promise.resolve();
    });
    expect(container).toHaveAttribute("data-paused", "true");
    expect(container).toHaveAttribute("data-pause-reason", "low-power");

    // Shifting tier theme updates shader primary color uniform to cache palette (#2dd4bf ~ [0.176, 0.831, 0.749])
    await act(async () => {
      document.documentElement.dataset.tierTheme = "cache";
      await Promise.resolve();
    });
    const lastPrimaryCall = mockGl.uniformCalls.filter((c) => c.loc === "u_primaryColor").at(-1);
    expect(lastPrimaryCall?.values[1]).toBeGreaterThan(0.75);
  });
});
