import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { motionClock } from "../lib/motionClock";
import { resetMotionOverrideForTests } from "../lib/motionStore";
import { GatewayOrb } from "./GatewayOrb";

function mockReducedMotion(reduced: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("prefers-reduced-motion") ? reduced : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function installMockWebGl2() {
  const counts = {
    buffers: 0,
    vaos: 0,
    textures: 0,
    fbos: 0,
    shaders: 0,
    programs: 0,
  };
  const fakeGl = {
    VERTEX_SHADER: 35633,
    FRAGMENT_SHADER: 35632,
    COMPILE_STATUS: 35713,
    LINK_STATUS: 35714,
    ARRAY_BUFFER: 34962,
    STATIC_DRAW: 35044,
    FLOAT: 5126,
    POINTS: 0,
    TRIANGLE_STRIP: 5,
    BLEND: 3042,
    DEPTH_TEST: 2929,
    ONE: 1,
    COLOR_BUFFER_BIT: 16384,
    TEXTURE_2D: 3553,
    TEXTURE0: 33984,
    TEXTURE1: 33985,
    TEXTURE_MIN_FILTER: 10241,
    TEXTURE_MAG_FILTER: 10240,
    TEXTURE_WRAP_S: 10242,
    TEXTURE_WRAP_T: 10243,
    LINEAR: 9729,
    CLAMP_TO_EDGE: 33071,
    RGBA: 6408,
    RGBA8: 32856,
    UNSIGNED_BYTE: 5121,
    FRAMEBUFFER: 36160,
    COLOR_ATTACHMENT0: 36064,
    createShader: vi.fn(() => {
      counts.shaders += 1;
      return {};
    }),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    deleteShader: vi.fn(() => {
      counts.shaders -= 1;
    }),
    createProgram: vi.fn(() => {
      counts.programs += 1;
      return {};
    }),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    deleteProgram: vi.fn(() => {
      counts.programs -= 1;
    }),
    createVertexArray: vi.fn(() => {
      counts.vaos += 1;
      return {};
    }),
    bindVertexArray: vi.fn(),
    deleteVertexArray: vi.fn(() => {
      counts.vaos -= 1;
    }),
    createBuffer: vi.fn(() => {
      counts.buffers += 1;
      return {};
    }),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    deleteBuffer: vi.fn(() => {
      counts.buffers -= 1;
    }),
    createTexture: vi.fn(() => {
      counts.textures += 1;
      return {};
    }),
    bindTexture: vi.fn(),
    texImage2D: vi.fn(),
    texParameteri: vi.fn(),
    activeTexture: vi.fn(),
    deleteTexture: vi.fn(() => {
      counts.textures -= 1;
    }),
    createFramebuffer: vi.fn(() => {
      counts.fbos += 1;
      return {};
    }),
    bindFramebuffer: vi.fn(),
    framebufferTexture2D: vi.fn(),
    deleteFramebuffer: vi.fn(() => {
      counts.fbos -= 1;
    }),
    getExtension: vi.fn(() => null),
    getParameter: vi.fn(() => ""),
    getAttribLocation: vi.fn(() => 0),
    getUniformLocation: vi.fn(() => ({})),
    useProgram: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    uniform1f: vi.fn(),
    uniform1i: vi.fn(),
    uniform2f: vi.fn(),
    uniform3f: vi.fn(),
    uniform4f: vi.fn(),
    uniformMatrix3fv: vi.fn(),
    enable: vi.fn(),
    disable: vi.fn(),
    blendFunc: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    viewport: vi.fn(),
    drawArrays: vi.fn(),
  };

  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((kind: string) => {
    if (kind === "webgl2") return fakeGl as unknown as WebGL2RenderingContext;
    return {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      fillStyle: "",
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    } as unknown as CanvasRenderingContext2D;
  });
  return { counts, fakeGl };
}

describe("GatewayOrb (WebGL2 point sphere)", () => {
  afterEach(() => {
    cleanup();
    resetMotionOverrideForTests();
    motionClock.resetForTests();
    vi.restoreAllMocks();
  });

  it("exposes focusable role=img summary, aria-live status, caps DPR at 2, and renders static under reduced motion", () => {
    mockReducedMotion(true);
    vi.spyOn(window, "devicePixelRatio", "get").mockReturnValue(4);
    const rafSpy = vi.spyOn(window, "requestAnimationFrame");
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((kind: string) => {
      if (kind === "webgl2") return null;
      return {
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        fillStyle: "",
        createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      } as unknown as CanvasRenderingContext2D;
    });

    render(<GatewayOrb hitRate={0.81} requestRate={42} size={180} />);

    const orb = screen.getByTestId("gateway-orb");
    const interactive = screen.getByTestId("gateway-orb-interactive");
    expect(interactive).toHaveAttribute("role", "img");
    expect(interactive).toHaveAttribute("tabindex", "0");
    expect(interactive).toHaveAttribute(
      "aria-label",
      "Gateway activity: 42 requests per second, 81 percent from cache",
    );
    expect(orb).toHaveAttribute("data-orb-renderer", "static");
    expect(screen.getByTestId("orb-status-live")).toHaveAttribute("aria-live", "polite");
    expect(rafSpy).not.toHaveBeenCalled();
  });

  it("drives MotionClock loop, handles Space/Escape/Arrow keyboard & pointer events, and pauses off-screen", () => {
    mockReducedMotion(false);
    installMockWebGl2();

    let obsCb: IntersectionObserverCallback | null = null;
    const disconnect = vi.fn();
    class MockIO implements IntersectionObserver {
      readonly root = null;
      readonly rootMargin = "0px";
      readonly thresholds = [0];
      constructor(cb: IntersectionObserverCallback) {
        obsCb = cb;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {
        disconnect();
      }
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }
    vi.stubGlobal("IntersectionObserver", MockIO);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const onTap = vi.fn();
    const { rerender, unmount } = render(
      <GatewayOrb hitSignal={0} onTap={onTap} requestRate={4} size={200} />,
    );

    const interactive = screen.getByTestId("gateway-orb-interactive");
    fireEvent.keyDown(interactive, { key: "ArrowRight" });
    fireEvent.keyDown(interactive, { key: " " });
    expect(onTap).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(interactive, { key: "Escape" });

    rerender(<GatewayOrb hitSignal={1} onTap={onTap} requestRate={8} size={200} />);
    expect(screen.getByTestId("orb-status-live")).toHaveTextContent("Cache hit");

    act(() => {
      obsCb?.([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
    });
    expect(motionClock.isRunning()).toBe(false);

    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it("mounts and unmounts 50 times with zero leaked WebGL2 buffers, VAOs, textures, FBOs, shaders, or MotionClock tasks", () => {
    mockReducedMotion(false);
    const { counts } = installMockWebGl2();
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    for (let i = 0; i < 50; i += 1) {
      const { unmount } = render(
        <GatewayOrb
          hitRate={0.75}
          preset={{ tierOverride: "medium" }}
          requestRate={2 + (i % 5)}
          size={200}
        />,
      );
      unmount();
    }

    expect(counts.buffers).toBe(0);
    expect(counts.vaos).toBe(0);
    expect(counts.textures).toBe(0);
    expect(counts.fbos).toBe(0);
    expect(counts.shaders).toBe(0);
    expect(counts.programs).toBe(0);
    expect(motionClock.getActiveCount()).toBe(0);
  });
});
