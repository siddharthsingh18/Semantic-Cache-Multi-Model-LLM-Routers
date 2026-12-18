import { afterEach, describe, expect, it, vi } from "vitest";
import { motionClock } from "./motionClock";

describe("SharedMotionClock", () => {
  afterEach(() => {
    motionClock.resetForTests();
    vi.restoreAllMocks();
  });

  it("executes tasks once per shared rAF frame ordered read -> update -> write -> render", () => {
    const callbacks: FrameRequestCallback[] = [];
    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      callbacks.push(cb);
      return callbacks.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const order: string[] = [];
    const unsubRender = motionClock.subscribe({
      id: "t-render",
      phase: "render",
      priority: 80,
      tick: () => {
        order.push("render");
        return false;
      },
    });
    const unsubWrite = motionClock.subscribe({
      id: "t-write",
      phase: "write",
      priority: 90,
      tick: () => {
        order.push("write");
        return false;
      },
    });
    const unsubRead = motionClock.subscribe({
      id: "t-read",
      phase: "read",
      priority: 10,
      tick: () => {
        order.push("read");
        return false;
      },
    });

    expect(rafSpy).toHaveBeenCalledTimes(1);
    callbacks[0]?.(16.7);
    expect(order).toEqual(["read", "write", "render"]);
    expect(motionClock.getActiveCount()).toBe(0);

    unsubRender();
    unsubWrite();
    unsubRead();
  });

  it("pauses when document becomes hidden and cancels scheduled rAF", () => {
    const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(77);

    const unsub = motionClock.subscribe({
      id: "keep-running",
      tick: () => true,
    });
    expect(motionClock.isRunning()).toBe(true);

    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(cancelSpy).toHaveBeenCalledWith(77);
    expect(motionClock.isRunning()).toBe(false);

    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(motionClock.isRunning()).toBe(true);

    unsub();
  });
});
