import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuroraBackground } from "./AuroraBackground";

function mockMatchMedia(reduced: boolean) {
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

describe("AuroraBackground", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders three aurora orbs and pauses animation when document becomes hidden", () => {
    mockMatchMedia(false);
    let hiddenState: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => hiddenState,
    });

    render(<AuroraBackground />);
    const bg = screen.getByTestId("aurora-background");
    expect(bg.children).toHaveLength(3);
    expect(bg).toHaveAttribute("data-aurora-paused", "false");
    expect(bg).toHaveAttribute("data-reduced-motion", "false");

    hiddenState = "hidden";
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(bg).toHaveAttribute("data-aurora-paused", "true");
  });

  it("stops motion completely when prefers-reduced-motion is active", () => {
    mockMatchMedia(true);
    render(<AuroraBackground />);
    const bg = screen.getByTestId("aurora-background");
    expect(bg).toHaveAttribute("data-reduced-motion", "true");
    expect(bg).toHaveAttribute("data-aurora-paused", "true");
  });
});
