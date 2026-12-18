import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrandLockup } from "./BrandLockup";
import { BrandMark } from "./BrandMark";

function setReducedMotion(matches: boolean) {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
    matches: query.includes("prefers-reduced-motion") ? matches : false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  }));
}

describe("BrandMark & BrandLockup", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders all 3 prism/lens options statically without decorative entrance animation", () => {
    setReducedMotion(false);
    const { rerender } = render(<BrandMark label="Oriel lens" variant="facet" />);
    expect(screen.getByRole("img", { name: "Oriel lens" })).toHaveAttribute(
      "data-animate",
      "false",
    );
    expect(screen.getByRole("img", { name: "Oriel lens" })).toHaveAttribute(
      "data-variant",
      "facet",
    );

    rerender(<BrandMark label="Oriel monolith" variant="monolith" />);
    expect(screen.getByRole("img", { name: "Oriel monolith" })).toHaveAttribute(
      "data-variant",
      "monolith",
    );

    rerender(<BrandMark label="Oriel aperture" variant="aperture" />);
    expect(screen.getByRole("img", { name: "Oriel aperture" })).toHaveAttribute(
      "data-variant",
      "aperture",
    );
  });

  it("renders statically under prefers-reduced-motion", () => {
    setReducedMotion(true);
    render(<BrandMark label="Oriel static" variant="facet" />);
    expect(screen.getByRole("img", { name: "Oriel static" })).toHaveAttribute(
      "data-animate",
      "false",
    );
  });

  it("renders horizontal and stacked lockups in dark and monochrome tones", () => {
    setReducedMotion(true);
    const { container } = render(
      <div>
        <BrandLockup layout="horizontal" tone="gradient" />
        <BrandLockup layout="stacked" tone="mono-dark" />
      </div>,
    );
    expect(screen.getAllByText("Oriel")).toHaveLength(2);
    expect(container.querySelectorAll("svg")).toHaveLength(2);
  });
});
