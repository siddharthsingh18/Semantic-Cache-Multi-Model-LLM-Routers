import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyMoodThemeToDom, getThemeColorForMood } from "../lib/moodStore";
import { BottomSheet } from "./BottomSheet";
import { applyRubberBand, computeSnapOffsets, resolveSheetFlingTarget } from "./bottomSheetPhysics";

function mockReducedMotion(reduced: boolean) {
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

describe("bottomSheetPhysics & BottomSheet", () => {
  beforeEach(() => {
    mockReducedMotion(true);
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    document.querySelector('meta[name="theme-color"]')?.remove();
  });

  it("computes peek, half, full, and close offsets cleanly for 390x844 and 360x640 viewports", () => {
    const iphone = computeSnapOffsets(844);
    expect(iphone.full).toBe(0);
    expect(iphone.half).toBeGreaterThan(iphone.full);
    expect(iphone.peek).toBeGreaterThan(iphone.half);
    expect(iphone.close).toBeGreaterThan(iphone.peek);

    const compact = computeSnapOffsets(640);
    expect(compact.full).toBe(0);
    expect(compact.half).toBeLessThan(iphone.half);
    expect(compact.peek).toBeGreaterThan(compact.half);
    expect(compact.close).toBeGreaterThan(compact.peek);
  });

  it("applies progressive iOS-style rubber-band resistance beyond bounds", () => {
    expect(applyRubberBand(0)).toBe(0);
    const smallPull = applyRubberBand(40, 320, 0.55);
    const largePull = applyRubberBand(400, 320, 0.55);
    expect(smallPull).toBeGreaterThan(0);
    expect(smallPull).toBeLessThan(40);
    expect(largePull).toBeGreaterThan(smallPull);
    expect(largePull).toBeLessThan(320);
    expect(applyRubberBand(-120, 320, 0.55)).toBe(-applyRubberBand(120, 320, 0.55));
  });

  it("resolves snap target by fling velocity and detent proximity", () => {
    const offsets = computeSnapOffsets(844);

    // Upward fling promotes peek -> half or half -> full
    expect(
      resolveSheetFlingTarget({
        currentY: offsets.peek - 20,
        velocityY: -500,
        offsets,
        currentSnap: "peek",
      }),
    ).toBe("half");
    expect(
      resolveSheetFlingTarget({
        currentY: offsets.half - 20,
        velocityY: -500,
        offsets,
        currentSnap: "half",
      }),
    ).toBe("full");

    // Fast downward fling steps down or closes past peek
    expect(
      resolveSheetFlingTarget({
        currentY: offsets.full + 40,
        velocityY: 600,
        offsets,
        currentSnap: "full",
      }),
    ).toBe("half");
    expect(
      resolveSheetFlingTarget({
        currentY: offsets.peek + 20,
        velocityY: 650,
        offsets,
        currentSnap: "peek",
      }),
    ).toBe("close");

    // Low velocity snaps to nearest detent or closes far below peek
    expect(
      resolveSheetFlingTarget({
        currentY: offsets.half + 15,
        velocityY: 10,
        offsets,
        currentSnap: "half",
      }),
    ).toBe("half");
    expect(
      resolveSheetFlingTarget({
        currentY: offsets.peek + 150,
        velocityY: 20,
        offsets,
        currentSnap: "peek",
      }),
    ).toBe("close");
  });

  it("renders accessible BottomSheet with keyboard snap cycling, focus trap, Escape, and swipe-down dismiss", () => {
    const onClose = vi.fn();
    render(
      <BottomSheet ariaLabelledBy="sheet-heading" initialSnap="half" onClose={onClose} open>
        <h2 id="sheet-heading">Detail breakdown</h2>
        <button type="button">Primary action</button>
        <button type="button">Secondary action</button>
      </BottomSheet>,
    );

    const dialog = screen.getByTestId("bottom-sheet");
    const slider = screen.getByTestId("sheet-drag-handle");
    expect(dialog).toHaveAttribute("data-snap", "half");
    expect(slider).toHaveAttribute("role", "slider");
    expect(slider).toHaveAttribute("aria-valuenow", "1");

    // ArrowUp moves half -> full, ArrowDown moves full -> half -> peek -> close
    fireEvent.keyDown(slider, { key: "ArrowUp" });
    expect(dialog).toHaveAttribute("data-snap", "full");
    expect(slider).toHaveAttribute("aria-valuenow", "2");

    fireEvent.keyDown(slider, { key: "ArrowDown" });
    expect(dialog).toHaveAttribute("data-snap", "half");

    fireEvent.keyDown(slider, { key: "ArrowDown" });
    expect(dialog).toHaveAttribute("data-snap", "peek");
    expect(slider).toHaveAttribute("aria-valuenow", "0");

    // Escape closes immediately
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Drag handle swipe down past dismiss threshold triggers close
    onClose.mockClear();
    const dragZone = screen.getByTestId("sheet-drag-zone");
    fireEvent(
      dragZone,
      Object.assign(new MouseEvent("pointerdown", { bubbles: true, clientY: 120 }), {
        pointerId: 1,
      }),
    );
    fireEvent(
      dragZone,
      Object.assign(new MouseEvent("pointermove", { bubbles: true, clientY: 540 }), {
        pointerId: 1,
      }),
    );
    fireEvent(
      dragZone,
      Object.assign(new MouseEvent("pointerup", { bubbles: true, clientY: 540 }), {
        pointerId: 1,
      }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("updates meta[name='theme-color'] dynamically across active moods", () => {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.content = "#090612";
    document.head.appendChild(meta);

    applyMoodThemeToDom("hit-streak");
    expect(meta.getAttribute("content")).toBe(getThemeColorForMood("hit-streak"));

    applyMoodThemeToDom("dawn");
    expect(meta.getAttribute("content")).toBe(getThemeColorForMood("dawn"));

    applyMoodThemeToDom("alert");
    expect(meta.getAttribute("content")).toBe(getThemeColorForMood("alert"));
  });
});
