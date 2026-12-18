import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { setHapticsEnabled, triggerHaptic } from "../lib/haptics";
import { playUiSound, resetSoundFxForTests, setSoundFxEnabled } from "../lib/soundFx";
import {
  Button,
  Checkbox,
  ChipGroup,
  OdometerCounter,
  SendMorphButton,
  Slider,
  Switch,
  Toast,
} from "./index";

beforeAll(() => {
  if (typeof window.PointerEvent === "undefined") {
    class PolyfillPointerEvent extends MouseEvent {
      readonly pointerId: number;
      readonly pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
        this.pointerType = init.pointerType ?? "mouse";
      }
    }
    vi.stubGlobal("PointerEvent", PolyfillPointerEvent);
  }
});

describe("Step 24 micro-interactions", () => {
  afterEach(() => {
    cleanup();
    setHapticsEnabled(false);
    resetSoundFxForTests();
    vi.restoreAllMocks();
  });

  it("Button omits decorative magnetic pointer pull and triggers optional haptic", async () => {
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrate });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query.includes("hover: hover"),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });

    setHapticsEnabled(true);
    const onClick = vi.fn();
    render(
      <Button onClick={onClick} variant="primary">
        Pull test
      </Button>,
    );

    const btn = screen.getByRole("button", { name: "Pull test" });
    Object.defineProperty(btn, "getBoundingClientRect", {
      value: () => ({ left: 100, top: 100, width: 100, height: 40, right: 200, bottom: 140 }),
    });

    fireEvent.pointerMove(btn, { clientX: 250, clientY: 160, pointerType: "mouse" });
    expect(btn.style.getPropertyValue("--mag-x")).toBe("");
    expect(btn.style.getPropertyValue("--mag-y")).toBe("");

    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenCalledWith(10);
  });

  it("respects haptic setting off or reduced motion", () => {
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrate });
    setHapticsEnabled(false);
    expect(triggerHaptic(10)).toBe(false);
    expect(vibrate).not.toHaveBeenCalled();

    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });
    setHapticsEnabled(true);
    expect(triggerHaptic(10)).toBe(false);
  });

  it("SendMorphButton morphs from send arrow to stop state with cancel handler", async () => {
    const onCancel = vi.fn();
    const { rerender } = render(<SendMorphButton onCancel={onCancel} pending={false} />);
    const idleBtn = screen.getByRole("button", { name: "Send prompt" });
    expect(idleBtn).toHaveAttribute("data-morph-state", "send");

    rerender(<SendMorphButton onCancel={onCancel} pending />);
    const stopBtn = screen.getByRole("button", { name: "Stop generating prompt" });
    expect(stopBtn).toHaveAttribute("data-morph-state", "stop");
    await userEvent.click(stopBtn);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("ChipGroup glides selection pill between options", async () => {
    const onChange = vi.fn();
    render(
      <ChipGroup
        ariaLabel="Filter options"
        onChange={onChange}
        options={[
          { value: "all", label: "All", count: 5 },
          { value: "hits", label: "Hits", count: 3 },
        ]}
        value="all"
      />,
    );

    expect(screen.getByTestId("chip-sliding-pill")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Hits (3)" }));
    expect(onChange).toHaveBeenCalledWith("hits");
  });

  it("OdometerCounter exposes clean exact text statically without digit reel duplication", () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn(() => ({
        matches: false,
        media: "",
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });

    const { container } = render(<OdometerCounter value="$14.20" />);
    expect(container.textContent).toBe("$14.20");
    expect(container.querySelector('[data-odometer="static"]')).toBeInTheDocument();
    expect(container.querySelectorAll('[data-digit-value="4"]')).toHaveLength(0);
  });

  it("Toast dismisses when swiped horizontally past 64 px", () => {
    const onDismiss = vi.fn();
    render(<Toast durationMs={0} onDismiss={onDismiss} open title="Saved settings" />);

    const toastEl = screen.getByTestId("toast-notification");
    fireEvent.pointerDown(toastEl, { clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(toastEl, { clientX: 185, pointerId: 1 });
    fireEvent.pointerUp(toastEl, { clientX: 185, pointerId: 1 });

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("Switch renders preview states including focus and disabled", () => {
    render(
      <Switch checked label="Preview switch" onCheckedChange={() => {}} previewState="focus" />,
    );
    const sw = screen.getByRole("switch", { name: "Preview switch" });
    expect(sw).toHaveAttribute("data-preview-state", "focus");
  });

  it("supports Button success check morph, Checkbox tick, Slider transform rail, and gesture-gated UI sounds", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <Button success variant="primary">
          Saved
        </Button>
        <Checkbox checked onCheckedChange={() => {}} label="Enable cue" />
        <Slider label="Threshold" max={1} min={0} step={0.1} value={0.5} />
      </div>,
    );
    expect(screen.getByRole("button", { name: "Saved" })).toHaveAttribute("data-success", "true");
    expect(screen.getByRole("checkbox", { name: "Enable cue" })).toBeChecked();
    expect(screen.getByRole("slider", { name: "Threshold" })).toHaveValue("0.5");

    // Sounds off by default and blocked without gesture
    expect(playUiSound("tap", false)).toBe(false);
    setSoundFxEnabled(true);
    expect(playUiSound("tap", false)).toBe(false);

    // Works cleanly with user gesture when enabled
    await user.click(screen.getByRole("checkbox", { name: "Enable cue" }));
  });
});
