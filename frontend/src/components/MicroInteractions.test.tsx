import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reloadHapticsFromStorage, setHapticsEnabled } from "../lib/haptics";
import { Button, ChipGroup, Input, OdometerCounter, SendStopButton, Switch, Toast } from "./index";

function stubMatchMedia({ coarse = false, reduced = false } = {}) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("prefers-reduced-motion: reduce")
        ? reduced
        : query.includes("pointer: coarse") || query.includes("hover: none")
          ? coarse
          : query.includes("hover: hover") || query.includes("pointer: fine")
            ? !coarse
            : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

describe("Polished micro-interactions", () => {
  afterEach(() => {
    cleanup();
    setHapticsEnabled(false);
    try {
      window.localStorage.removeItem("gateway.haptics.v1");
    } catch {
      // Ignore storage shim limitations in jsdom.
    }
    reloadHapticsFromStorage();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("applies desktop magnetic pull capped at 6px and resets on pointer leave", () => {
    stubMatchMedia({ coarse: false, reduced: false });
    render(<Button variant="primary">Magnetic CTA</Button>);
    const btn = screen.getByRole("button", { name: "Magnetic CTA" });

    vi.spyOn(btn, "getBoundingClientRect").mockReturnValue({
      x: 100,
      y: 100,
      left: 100,
      top: 100,
      right: 220,
      bottom: 145,
      width: 120,
      height: 45,
      toJSON: () => ({}),
    });

    fireEvent(
      btn,
      Object.assign(new MouseEvent("pointermove", { bubbles: true, clientX: 280, clientY: 220 }), {
        pointerType: "mouse",
      }),
    );
    const mx = parseFloat(btn.style.getPropertyValue("--mag-x"));
    const my = parseFloat(btn.style.getPropertyValue("--mag-y"));
    expect(Math.hypot(mx, my)).toBeGreaterThan(0);
    expect(Math.hypot(mx, my)).toBeLessThanOrEqual(6.01);

    fireEvent.pointerLeave(btn);
    expect(btn.style.getPropertyValue("--mag-x")).toBe("0px");
    expect(btn.style.getPropertyValue("--mag-y")).toBe("0px");
  });

  it("skips magnetic pull on coarse touch devices", () => {
    stubMatchMedia({ coarse: true, reduced: false });
    render(<Button variant="primary">Touch CTA</Button>);
    const btn = screen.getByRole("button", { name: "Touch CTA" });

    vi.spyOn(btn, "getBoundingClientRect").mockReturnValue({
      x: 100,
      y: 100,
      left: 100,
      top: 100,
      right: 220,
      bottom: 145,
      width: 120,
      height: 45,
      toJSON: () => ({}),
    });

    fireEvent(
      btn,
      Object.assign(new MouseEvent("pointermove", { bubbles: true, clientX: 200, clientY: 160 }), {
        pointerType: "touch",
      }),
    );
    expect(btn.style.getPropertyValue("--mag-x")).toBe("");
  });

  it("SendStopButton morphs icon path to stop square with progress ring and calls onStop", async () => {
    stubMatchMedia({ reduced: true });
    const user = userEvent.setup();
    const onStop = vi.fn();

    const { rerender } = render(<SendStopButton onStop={onStop} running={false} />);
    const sendBtn = screen.getByRole("button", { name: "Send prompt" });
    const initialPath = sendBtn.querySelector("path")?.getAttribute("d") ?? "";
    expect(initialPath).toContain("20.00 12.00");

    rerender(<SendStopButton onStop={onStop} progress={0.5} running />);
    const stopBtn = screen.getByRole("button", { name: "Stop" });
    expect(stopBtn).toHaveAttribute("aria-busy", "true");
    const stopPath = stopBtn.querySelector("path")?.getAttribute("d") ?? "";
    expect(stopPath).toContain("17.00 17.00");
    expect(stopBtn.querySelectorAll("circle")).toHaveLength(2);

    await user.click(stopBtn);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("OdometerCounter updates digit reels on repeated changes while preserving textContent", () => {
    stubMatchMedia({ reduced: true });
    const { rerender } = render(<OdometerCounter data-testid="odo" value="$4.70" />);
    const el = screen.getByTestId("odo");
    expect(el).toHaveTextContent("$4.70");

    const digitWindows = el.querySelectorAll("[data-digit]");
    expect(Array.from(digitWindows).map((n) => n.getAttribute("data-digit"))).toEqual([
      "4",
      "7",
      "0",
    ]);

    rerender(<OdometerCounter data-testid="odo" value="$9.85" />);
    expect(el).toHaveTextContent("$9.85");
    expect(
      Array.from(el.querySelectorAll("[data-digit]")).map((n) => n.getAttribute("data-digit")),
    ).toEqual(["9", "8", "5"]);
  });

  it("Toast supports swipe-to-dismiss and ignores button taps during swipe", () => {
    vi.useFakeTimers();
    stubMatchMedia({ reduced: false });
    const onDismiss = vi.fn();

    render(<Toast onDismiss={onDismiss} open title="Saved settings" tone="success" />);
    const toast = screen.getByRole("status");

    const dispatchPointer = (type: string, clientX: number) => {
      fireEvent(
        toast,
        Object.assign(new MouseEvent(type, { bubbles: true, clientX }), { pointerId: 1 }),
      );
    };

    // Swipe below threshold returns to rest
    dispatchPointer("pointerdown", 200);
    dispatchPointer("pointermove", 225);
    dispatchPointer("pointerup", 225);
    expect(onDismiss).not.toHaveBeenCalled();

    // Swipe past 72px dismisses
    dispatchPointer("pointerdown", 200);
    dispatchPointer("pointermove", 300);
    dispatchPointer("pointerup", 300);

    act(() => {
      vi.advanceTimersByTime(160);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("Input marks aria-invalid and replays shake on shakeKey increment", () => {
    vi.useFakeTimers();
    stubMatchMedia({ reduced: false });

    const { rerender } = render(
      <Input aria-label="Tenant" invalid={false} shakeKey={0} value="" onChange={() => {}} />,
    );
    const input = screen.getByLabelText("Tenant");
    expect(input).not.toHaveAttribute("data-invalid");

    rerender(<Input aria-label="Tenant" invalid shakeKey={1} value="" onChange={() => {}} />);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.className).toContain("shakeOnce");

    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(input.className).not.toContain("shakeOnce");

    rerender(<Input aria-label="Tenant" invalid shakeKey={2} value="" onChange={() => {}} />);
    expect(input.className).toContain("shakeOnce");
    vi.useRealTimers();
  });

  it("haptics triggers navigator.vibrate(10) on mobile coarse pointer only when enabled", async () => {
    const user = userEvent.setup();
    const vibrateMock = vi.fn(() => true);
    Object.defineProperty(navigator, "vibrate", {
      configurable: true,
      writable: true,
      value: vibrateMock,
    });

    stubMatchMedia({ coarse: true, reduced: false });
    render(
      <div>
        <Switch checked={false} label="Mode switch" onCheckedChange={() => {}} />
        <ChipGroup
          ariaLabel="Tiers"
          items={[
            { id: "small", label: "Small" },
            { id: "large", label: "Large" },
          ]}
          onChange={() => {}}
          value="small"
        />
      </div>,
    );

    await user.click(screen.getByRole("switch", { name: "Mode switch" }));
    expect(vibrateMock).not.toHaveBeenCalled();

    setHapticsEnabled(true);
    await user.click(screen.getByRole("button", { name: "Large" }));
    expect(vibrateMock).toHaveBeenCalledWith(10);

    // Desktop non-coarse pointer skips vibrate even when setting is enabled
    vibrateMock.mockClear();
    stubMatchMedia({ coarse: false, reduced: false });
    await user.click(screen.getByRole("switch", { name: "Mode switch" }));
    expect(vibrateMock).not.toHaveBeenCalled();
  });
});
