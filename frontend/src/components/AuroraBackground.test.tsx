import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuroraBackground } from "./AuroraBackground";

describe("AuroraBackground", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders three aurora radial gradient blobs behind content", () => {
    render(<AuroraBackground />);
    const container = screen.getByTestId("aurora-background");
    expect(container).toHaveAttribute("aria-hidden", "true");
    expect(container).toHaveAttribute("data-paused", "false");
    expect(container.querySelectorAll("[data-aurora-blob]")).toHaveLength(3);
  });

  it("pauses animation when document becomes hidden and resumes when visible", () => {
    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);

    render(<AuroraBackground />);
    const container = screen.getByTestId("aurora-background");
    expect(container).toHaveAttribute("data-paused", "false");

    hidden = true;
    fireEvent(document, new Event("visibilitychange"));
    expect(container).toHaveAttribute("data-paused", "true");

    hidden = false;
    fireEvent(document, new Event("visibilitychange"));
    expect(container).toHaveAttribute("data-paused", "false");
  });
});
