import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BottomSheet } from "./BottomSheet";

function mockMobileViewport() {
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("min-width: 900px")
      ? false
      : query.includes("prefers-reduced-motion")
        ? true
        : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

describe("BottomSheet", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("supports peek, half, full snap points via drag handle keyboard & Escape dismissal on mobile", () => {
    mockMobileViewport();
    const onClose = vi.fn();

    render(
      <BottomSheet
        ariaLabelledBy="sheet-title"
        initialSnap="half"
        onClose={onClose}
        open
        restoreFocusEl={null}
      >
        <h2 id="sheet-title">Request detail sheet</h2>
        <button type="button">Action</button>
      </BottomSheet>,
    );

    const sheet = screen.getByTestId("bottom-sheet");
    expect(sheet).toHaveAttribute("data-snap", "half");

    const handle = screen.getByTestId("sheet-drag-handle");
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    expect(sheet).toHaveAttribute("data-snap", "full");

    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(sheet).toHaveAttribute("data-snap", "half");

    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(sheet).toHaveAttribute("data-snap", "peek");

    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("renders desktop drawer layout at >= 900 px", () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("min-width: 900px") || query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    render(
      <BottomSheet
        ariaLabelledBy="desk-title"
        desktopVariant="drawer"
        onClose={() => {}}
        open
        restoreFocusEl={null}
      >
        <h2 id="desk-title">Desktop panel</h2>
      </BottomSheet>,
    );

    expect(screen.getByTestId("bottom-sheet")).toHaveAttribute("data-snap", "desktop");
    expect(screen.queryByTestId("sheet-drag-handle")).not.toBeInTheDocument();
  });
});
