import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { motionClock } from "../lib/motionClock";
import { GatewayPrism } from "./GatewayPrism";
import { buildCrystalPrismGeometry } from "./prismGeometry";
import { createPrismWebGlPipeline, selectInitialPrismTier } from "./prismRenderer";
import { createPrismController } from "./prismShader";

function mockMotion(reduced: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("prefers-reduced-motion") ? reduced : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function createTrackedFakeGl() {
  const counts = {
    buffers: 0,
    textures: 0,
    framebuffers: 0,
    programs: 0,
    shaders: 0,
    draws: 0,
  };

  const fakeGl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    FRAMEBUFFER: 0x8d40,
    COLOR_ATTACHMENT0: 0x8ce0,
    DEPTH_TEST: 0x0b71,
    BLEND: 0x0be2,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    DEPTH_BUFFER_BIT: 0x0100,
    TRIANGLES: 0x0004,
    FLOAT: 0x1406,

    createShader: () => {
      counts.shaders += 1;
      return {};
    },
    deleteShader: () => {
      counts.shaders -= 1;
    },
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: () => true,
    createProgram: () => {
      counts.programs += 1;
      return {};
    },
    deleteProgram: () => {
      counts.programs -= 1;
    },
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: () => true,
    createBuffer: () => {
      counts.buffers += 1;
      return {};
    },
    deleteBuffer: () => {
      counts.buffers -= 1;
    },
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    createTexture: () => {
      counts.textures += 1;
      return {};
    },
    deleteTexture: () => {
      counts.textures -= 1;
    },
    bindTexture: vi.fn(),
    texParameteri: vi.fn(),
    texImage2D: vi.fn(),
    createFramebuffer: () => {
      counts.framebuffers += 1;
      return {};
    },
    deleteFramebuffer: () => {
      counts.framebuffers -= 1;
    },
    bindFramebuffer: vi.fn(),
    framebufferTexture2D: vi.fn(),
    useProgram: vi.fn(),
    getAttribLocation: () => 0,
    getUniformLocation: () => ({}),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    uniform1f: vi.fn(),
    uniform1i: vi.fn(),
    uniform2f: vi.fn(),
    uniform3f: vi.fn(),
    uniformMatrix4fv: vi.fn(),
    activeTexture: vi.fn(),
    viewport: vi.fn(),
    enable: vi.fn(),
    disable: vi.fn(),
    blendFunc: vi.fn(),
    clear: vi.fn(),
    drawArrays: () => {
      counts.draws += 1;
    },
  } as unknown as WebGLRenderingContext;

  return { fakeGl, counts };
}

describe("GatewayPrism 3D Crystal Engine", () => {
  afterEach(() => {
    cleanup();
    motionClock.resetForTests();
    vi.restoreAllMocks();
  });

  it("builds faceted asymmetric crystal geometry and adapts quality tier to device", () => {
    const geo = buildCrystalPrismGeometry();
    expect(geo.vertexCount).toBe(24 * 3);
    expect(geo.envPixels).toHaveLength(128 * 64 * 4);

    vi.spyOn(navigator, "hardwareConcurrency", "get").mockReturnValue(2);
    expect(selectInitialPrismTier()).toBe("low");
    vi.spyOn(navigator, "hardwareConcurrency", "get").mockReturnValue(8);
    expect(selectInitialPrismTier()).toBe("high");
    expect(selectInitialPrismTier("medium")).toBe("medium");
  });

  it("disposes every buffer, texture, framebuffer, shader, and program with zero leaks across 50 mount/unmount cycles", () => {
    const { fakeGl, counts } = createTrackedFakeGl();
    const palette = {
      base: [0.05, 0.04, 0.1] as [number, number, number],
      teal: [0.18, 0.83, 0.75] as [number, number, number],
      violet: [0.49, 0.36, 1] as [number, number, number],
      indigo: [0.6, 0.58, 0.72] as [number, number, number],
      amber: [0.98, 0.75, 0.14] as [number, number, number],
      rose: [0.98, 0.44, 0.52] as [number, number, number],
    };

    for (let i = 0; i < 50; i += 1) {
      const pipe = createPrismWebGlPipeline(fakeGl, 256, 172, palette, "high");
      expect(pipe).not.toBeNull();
      pipe?.draw({
        timeSec: i * 0.1,
        rotX: 0.2,
        rotY: -0.3,
        requestRate: 2.5,
        cacheShare: 0.6,
        smallShare: 0.25,
        largeShare: 0.15,
        hitPulse: 0.8,
        blockPulse: 0,
        errorPulse: 0,
        largePulse: 0.2,
      });
      // Two-pass FBO + screen + crystal = 3 draws at high tier
      expect(counts.draws).toBe(3);
      counts.draws = 0;

      pipe?.setQualityTier("low");
      pipe?.draw({
        timeSec: i * 0.2,
        rotX: 0.2,
        rotY: -0.3,
        requestRate: 1,
        cacheShare: 0.6,
        smallShare: 0.25,
        largeShare: 0.15,
        hitPulse: 0,
        blockPulse: 0.5,
        errorPulse: 0,
        largePulse: 0,
      });
      // Low tier skips FBO pass -> 2 draws
      expect(counts.draws).toBe(2);
      counts.draws = 0;

      pipe?.destroy();
    }

    expect(counts.buffers).toBe(0);
    expect(counts.textures).toBe(0);
    expect(counts.framebuffers).toBe(0);
    expect(counts.programs).toBe(0);
    expect(counts.shaders).toBe(0);
  });

  it("handles webglcontextlost and automatic webglcontextrestored cleanly", () => {
    const { fakeGl, counts } = createTrackedFakeGl();
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getContext").mockReturnValue(fakeGl);
    const onLost = vi.fn();
    const onRestored = vi.fn();

    const ctrl = createPrismController(canvas, {
      logicalWidth: 256,
      logicalHeight: 172,
      initialUniforms: {
        timeSec: 0,
        rotX: 0.2,
        rotY: -0.3,
        requestRate: 0,
        cacheShare: 0.5,
        smallShare: 0.3,
        largeShare: 0.2,
        hitPulse: 0,
        blockPulse: 0,
        errorPulse: 0,
        largePulse: 0,
      },
      onContextLost: onLost,
      onContextRestored: onRestored,
    });
    expect(ctrl).not.toBeNull();
    expect(counts.buffers).toBe(2);

    canvas.dispatchEvent(new Event("webglcontextlost"));
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(counts.buffers).toBe(0);

    canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(counts.buffers).toBe(2);

    ctrl?.destroy();
    expect(counts.buffers).toBe(0);
  });

  it("supports keyboard arrow navigation/Esc reset and renders static fallback under reduced motion", () => {
    mockMotion(true);
    render(<GatewayPrism cacheShare={0.7} largeShare={0.1} requestRate={3.5} smallShare={0.2} />);

    const region = screen.getByTestId("gateway-prism");
    expect(region).toHaveAttribute("data-prism-renderer", "static");
    expect(region).toHaveAttribute(
      "aria-label",
      "Oriel crystal prism (3.5 req/s): 70% cache, 20% small, 10% large. Use arrow keys to rotate or Escape to reset.",
    );

    mockMotion(false);
    const { fakeGl } = createTrackedFakeGl();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(fakeGl);
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(11);

    const { unmount } = render(
      <GatewayPrism
        blockSignal={1}
        cacheShare={0.6}
        errorSignal={0}
        hitSignal={2}
        largeShare={0.2}
        largeSignal={1}
        requestRate={4}
        smallShare={0.2}
      />,
    );
    const activeRegions = screen.getAllByTestId("gateway-prism");
    const glRegion = activeRegions[activeRegions.length - 1];
    expect(glRegion).toHaveAttribute("data-prism-renderer", "webgl");

    fireEvent.keyDown(glRegion, { key: "ArrowRight" });
    fireEvent.keyDown(glRegion, { key: "Escape" });
    unmount();
  });

  it("mounts and unmounts React <GatewayPrism /> 50 times with zero leaked WebGL resources", () => {
    mockMotion(false);
    const { fakeGl, counts } = createTrackedFakeGl();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(fakeGl);
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(19);

    for (let i = 0; i < 50; i += 1) {
      const { unmount } = render(
        <GatewayPrism cacheShare={0.55} largeShare={0.2} requestRate={1.2} smallShare={0.25} />,
      );
      unmount();
    }

    expect(counts.buffers).toBe(0);
    expect(counts.textures).toBe(0);
    expect(counts.framebuffers).toBe(0);
    expect(counts.programs).toBe(0);
    expect(counts.shaders).toBe(0);
  });
});
