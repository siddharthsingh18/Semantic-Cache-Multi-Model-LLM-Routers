import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrandLockup, BrandMark } from "./BrandMark";

function setReducedMotionMatch(reduced: boolean) {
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

describe("BrandMark & BrandLockup", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders all 3 optical lens/prism SVG concepts cleanly from 16px to 400px", () => {
    setReducedMotionMatch(false);
    render(
      <div>
        <BrandMark label="Option A lens" size={16} variant="biconvex" />
        <BrandMark label="Option B ring" size={64} variant="slotted" />
        <BrandMark label="Option C wedge" size={400} variant="wedge" />
      </div>,
    );

    const optA = screen.getByRole("img", { name: "Option A lens" });
    const optB = screen.getByRole("img", { name: "Option B ring" });
    const optC = screen.getByRole("img", { name: "Option C wedge" });

    expect(optA).toHaveAttribute("data-variant", "biconvex");
    expect(optA).toHaveAttribute("width", "16");
    expect(optA).toHaveAttribute("data-animated", "true");
    expect(optB).toHaveAttribute("data-variant", "slotted");
    expect(optC).toHaveAttribute("data-variant", "wedge");
    expect(optC).toHaveAttribute("width", "400");
  });

  it("renders static SVG when prefers-reduced-motion is reduce and supports horizontal/stacked/mono lockups", () => {
    setReducedMotionMatch(true);
    const { container } = render(
      <div>
        <BrandMark label="Static mark" tone="mono-dark" />
        <BrandLockup layout="horizontal" subtitle="Cache · Guard · Router" tone="mono-light" />
        <BrandLockup layout="stacked" surface="white" />
      </div>,
    );

    expect(screen.getByRole("img", { name: "Static mark" })).toHaveAttribute(
      "data-animated",
      "false",
    );
    expect(screen.getByRole("img", { name: "Static mark" })).toHaveAttribute(
      "data-tone",
      "mono-dark",
    );
    expect(container.querySelector('[data-layout="horizontal"]')).toBeInTheDocument();
    expect(container.querySelector('[data-layout="stacked"]')).toBeInTheDocument();
    expect(screen.getAllByText("LLM Gateway").length).toBeGreaterThanOrEqual(2);
  });
});
