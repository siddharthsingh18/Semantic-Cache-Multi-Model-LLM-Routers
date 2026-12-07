import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GlassCard } from "../components";
import { useSharedLightModel } from "./lightModel";

function stubFineHover(matches: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("hover") ? matches : false,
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

function Harness() {
  useSharedLightModel();
  return (
    <div>
      <GlassCard data-testid="card-a" tint="teal">
        Card A
      </GlassCard>
      <GlassCard data-testid="card-b" onClick={() => {}} pressable tint="violet">
        Card B
      </GlassCard>
    </div>
  );
}

describe("Shared light model", () => {
  let rafQueue: Array<{ id: number; cb: FrameRequestCallback }>;
  let nextRafId: number;
  let rafSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    rafQueue = [];
    nextRafId = 1;
    rafSpy = vi.fn((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    });
    vi.stubGlobal("requestAnimationFrame", rafSpy);
    vi.stubGlobal(
      "cancelAnimationFrame",
      vi.fn((id: number) => {
        rafQueue = rafQueue.filter((item) => item.id !== id);
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("throttles multiple pointermove events to 1 rAF and sets --mx/--my via one shared listener", () => {
    stubFineHover(true);
    render(<Harness />);

    const cardA = screen.getByTestId("card-a");
    const cardB = screen.getByTestId("card-b");

    vi.spyOn(cardA, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 50,
      right: 400,
      bottom: 250,
      width: 300,
      height: 200,
      x: 100,
      y: 50,
      toJSON: () => ({}),
    });
    vi.spyOn(cardB, "getBoundingClientRect").mockReturnValue({
      left: 420,
      top: 50,
      right: 720,
      bottom: 250,
      width: 300,
      height: 200,
      x: 420,
      y: 50,
      toJSON: () => ({}),
    });

    // Rapid pointer moves before the next animation frame only enqueue 1 rAF callback
    const dispatchMove = (target: Element, clientX: number, clientY: number) => {
      const evt = new Event("pointermove", { bubbles: true }) as PointerEvent;
      Object.defineProperties(evt, {
        clientX: { value: clientX },
        clientY: { value: clientY },
        pointerType: { value: "mouse" },
      });
      target.dispatchEvent(evt);
    };

    dispatchMove(cardA, 120, 70);
    dispatchMove(cardA, 160, 90);
    dispatchMove(cardA, 225, 115);

    expect(rafSpy).toHaveBeenCalledTimes(1);

    act(() => {
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const frame of batch) frame.cb(16);
    });

    expect(cardA.style.getPropertyValue("--mx")).toBe("125px");
    expect(cardA.style.getPropertyValue("--my")).toBe("65px");
    expect(cardA).toHaveAttribute("data-pointer-lit", "true");
    expect(cardB).not.toHaveAttribute("data-pointer-lit");

    // Moving to card B transfers the active highlight and clears card A
    dispatchMove(cardB, 520, 140);
    act(() => {
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const frame of batch) frame.cb(32);
    });

    expect(cardA).not.toHaveAttribute("data-pointer-lit");
    expect(cardB).toHaveAttribute("data-pointer-lit", "true");
    expect(cardB.style.getPropertyValue("--mx")).toBe("100px");
    expect(cardB.style.getPropertyValue("--my")).toBe("90px");
  });

  it("ignores hover spotlight on touch/non-hover devices and lights pressable cards on touch press", () => {
    stubFineHover(false);
    render(<Harness />);

    const cardA = screen.getByTestId("card-a");
    const cardB = screen.getByTestId("card-b");

    const moveEvt = new Event("pointermove", { bubbles: true }) as PointerEvent;
    Object.defineProperties(moveEvt, {
      clientX: { value: 180 },
      clientY: { value: 90 },
      pointerType: { value: "touch" },
    });
    cardA.dispatchEvent(moveEvt);
    expect(rafSpy).not.toHaveBeenCalled();
    expect(cardA).not.toHaveAttribute("data-pointer-lit");

    const downEvt = new Event("pointerdown", { bubbles: true }) as PointerEvent;
    Object.defineProperty(downEvt, "pointerType", { value: "touch" });
    cardB.dispatchEvent(downEvt);
    expect(cardB).toHaveAttribute("data-touch-lit", "true");

    const upEvt = new Event("pointerup", { bubbles: true }) as PointerEvent;
    document.dispatchEvent(upEvt);
    expect(cardB).not.toHaveAttribute("data-touch-lit");
  });
});
