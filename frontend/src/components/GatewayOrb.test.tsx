import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GatewayOrb } from "./GatewayOrb";

function mockCanvas2D() {
  const ctx = {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    createRadialGradient: vi.fn(() => ({
      addColorStop: vi.fn(),
    })),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    drawImage: vi.fn(),
    fillStyle: "",
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => ctx as unknown as CanvasRenderingContext2D,
  );
  return ctx;
}

describe("GatewayOrb", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("provides aria-label with current rate, stays out of tab order, and caps DPR at 2", () => {
    mockCanvas2D();
    vi.stubGlobal("devicePixelRatio", 3);

    const { container, rerender } = render(<GatewayOrb requestRateRpm={0} />);
    const orb = screen.getByRole("img", {
      name: /Gateway activity orb: idle at 0 requests per minute/i,
    });
    expect(orb).not.toHaveAttribute("tabindex");

    const canvas = container.querySelector("canvas");
    expect(canvas).not.toBeNull();
    // Default fallback cssSize is 220 -> capped DPR = 2 => 440px (not 660px)
    expect(canvas?.width).toBe(440);
    expect(canvas?.height).toBe(440);

    rerender(<GatewayOrb cacheHits={5} guardBlocks={1} largeCalls={2} requestRateRpm={48} />);
    expect(
      screen.getByRole("img", {
        name: /Gateway activity orb: 48 requests per minute/i,
      }),
    ).toBeInTheDocument();
  });

  it("pauses when off-screen (IntersectionObserver) or tab hidden and cleans up on unmount", () => {
    mockCanvas2D();

    let ioCallback: IntersectionObserverCallback | null = null;
    const disconnectSpy = vi.fn();
    class MockIntersectionObserver {
      constructor(cb: IntersectionObserverCallback) {
        ioCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect = disconnectSpy;
    }
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);

    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);

    let rafCounter = 10;
    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => ++rafCounter);
    const cafSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const { unmount } = render(<GatewayOrb requestRateRpm={24} />);
    const orb = screen.getByTestId("gateway-orb");
    expect(orb).toHaveAttribute("data-running", "true");
    expect(rafSpy).toHaveBeenCalled();

    // Scrolled off-screen -> pauses
    act(() => {
      ioCallback?.(
        [{ isIntersecting: false } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    expect(orb).toHaveAttribute("data-running", "false");
    expect(cafSpy).toHaveBeenCalled();

    // Back in view -> resumes
    act(() => {
      ioCallback?.(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    expect(orb).toHaveAttribute("data-running", "true");

    // Tab hidden -> pauses
    hidden = true;
    act(() => {
      fireEvent(document, new Event("visibilitychange"));
    });
    expect(orb).toHaveAttribute("data-running", "false");

    unmount();
    expect(disconnectSpy).toHaveBeenCalled();
  });

  it("renders a single static frame when prefers-reduced-motion is set", () => {
    const ctx = mockCanvas2D();
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);

    render(<GatewayOrb requestRateRpm={60} />);
    const orb = screen.getByTestId("gateway-orb");
    expect(orb).toHaveAttribute("data-reduced-motion", "true");
    expect(orb).toHaveAttribute("data-running", "false");
    expect(rafSpy).not.toHaveBeenCalled();
    // Static frame drew points onto canvas once
    expect(ctx.clearRect).toHaveBeenCalledTimes(1);
    expect(ctx.fillRect.mock.calls.length + ctx.drawImage.mock.calls.length).toBeGreaterThan(500);
  });

  it("handles pointer lean and spring-back events cleanly", () => {
    mockCanvas2D();
    render(<GatewayOrb requestRateRpm={10} />);
    const orb = screen.getByTestId("gateway-orb");

    vi.spyOn(orb, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 200,
      right: 200,
      bottom: 200,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.pointerMove(orb, { clientX: 180, clientY: 40 });
    fireEvent.pointerUp(orb);
    fireEvent.pointerLeave(orb);
    fireEvent.pointerDown(orb, { clientX: 20, clientY: 180 });
    fireEvent.pointerCancel(orb);

    expect(orb).toBeInTheDocument();
  });

  it("selects quality tiers from device capabilities and exposes 24k/12k/4.5k point budgets", async () => {
    const { detectInitialQualityTier, QUALITY_TIER_SPECS } = await import("./gatewayOrb3d");

    expect(QUALITY_TIER_SPECS.high.pointCount).toBe(24_000);
    expect(QUALITY_TIER_SPECS.medium.pointCount).toBe(12_000);
    expect(QUALITY_TIER_SPECS.low.pointCount).toBe(4_500);

    vi.stubGlobal("innerWidth", 1440);
    vi.stubGlobal("navigator", { hardwareConcurrency: 8, deviceMemory: 8 });
    expect(detectInitialQualityTier()).toBe("high");

    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("navigator", { hardwareConcurrency: 4, deviceMemory: 4 });
    expect(detectInitialQualityTier()).toBe("medium");

    vi.stubGlobal("navigator", {
      hardwareConcurrency: 8,
      deviceMemory: 8,
      connection: { saveData: true },
    });
    expect(detectInitialQualityTier()).toBe("low");
  });

  it("does not lazy-load 3D module when prefers-reduced-motion is reduce and renders static frame", () => {
    const ctx = mockCanvas2D();
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

    const { container } = render(<GatewayOrb requestRateRpm={30} />);
    expect(container.querySelector('[data-testid="gateway-orb"]')).toHaveAttribute(
      "data-orb-renderer",
      "static2d",
    );
    expect(container.querySelector('[data-testid="gateway-orb-3d"]')).toBeNull();
    expect(ctx.clearRect).toHaveBeenCalledTimes(1);
  });
});
