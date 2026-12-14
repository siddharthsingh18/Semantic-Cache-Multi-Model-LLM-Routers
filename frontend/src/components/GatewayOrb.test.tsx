import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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

function mockCanvas2D() {
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    fillStyle: "",
    createRadialGradient: vi.fn(() => ({
      addColorStop: vi.fn(),
    })),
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
  });

  it("exposes accessible rate label, stays out of tab order, caps DPR at 2, and renders static frame under reduced motion", () => {
    mockReducedMotion(true);
    const ctx = mockCanvas2D();
    vi.spyOn(window, "devicePixelRatio", "get").mockReturnValue(4);
    const rafSpy = vi.spyOn(window, "requestAnimationFrame");

    render(<GatewayOrb requestRate={4.2} size={180} />);

    const canvas = screen.getByTestId("gateway-orb");
    expect(canvas).toHaveAttribute("role", "img");
    expect(canvas).toHaveAttribute(
      "aria-label",
      "Oriel gateway orb, recent traffic 4.2 requests per second",
    );
    expect(canvas).not.toHaveAttribute("tabindex");
    expect(canvas).toHaveAttribute("width", "360");
    expect(canvas).toHaveAttribute("height", "360");
    expect(rafSpy).not.toHaveBeenCalled();
    expect(ctx.clearRect).toHaveBeenCalledTimes(1);
    expect(ctx.fillRect).toHaveBeenCalled();
  });

  it("animates with rAF when active, pauses off-screen via IntersectionObserver, reacts to signals, and cleans up on unmount", () => {
    mockReducedMotion(false);
    mockCanvas2D();

    let observerCallback: IntersectionObserverCallback | null = null;
    const disconnectSpy = vi.fn();

    class MockIntersectionObserver implements IntersectionObserver {
      readonly root = null;
      readonly rootMargin = "0px";
      readonly thresholds = [0];
      constructor(cb: IntersectionObserverCallback) {
        observerCallback = cb;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {
        disconnectSpy();
      }
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);

    let nextId = 1;
    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => {
      nextId += 1;
      return nextId;
    });
    const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const { rerender, unmount } = render(
      <GatewayOrb blockSignal={0} hitSignal={0} largeSignal={0} requestRate={0} size={160} />,
    );

    const canvas = screen.getByTestId("gateway-orb");
    expect(canvas).toHaveAttribute("aria-label", "Oriel gateway orb, recent traffic idle");
    expect(rafSpy).toHaveBeenCalled();

    fireEvent.pointerMove(canvas.parentElement ?? canvas, { clientX: 60, clientY: 40 });
    fireEvent.pointerLeave(canvas.parentElement ?? canvas);

    rerender(
      <GatewayOrb blockSignal={1} hitSignal={1} largeSignal={1} requestRate={12.5} size={160} />,
    );
    expect(canvas).toHaveAttribute(
      "aria-label",
      "Oriel gateway orb, recent traffic 12.5 requests per second",
    );

    // Pause when scrolled out of view
    const callsBeforeHide = cancelSpy.mock.calls.length;
    act(() => {
      observerCallback?.(
        [{ isIntersecting: false } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    expect(cancelSpy.mock.calls.length).toBeGreaterThan(callsBeforeHide);

    unmount();
    expect(disconnectSpy).toHaveBeenCalled();
  });
});
