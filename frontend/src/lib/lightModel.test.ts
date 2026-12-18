import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getLightListenerCountForTest,
  isLightListenerAttachedForTest,
  retainLightSurface,
} from "./lightModel";

describe("shared rAF lightModel", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("attaches one global pointermove listener regardless of card count and cleans up on zero", () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    const rel1 = retainLightSurface();
    const rel2 = retainLightSurface();
    const rel3 = retainLightSurface();

    expect(getLightListenerCountForTest()).toBe(3);
    expect(isLightListenerAttachedForTest()).toBe(true);
    expect(addSpy.mock.calls.filter(([evt]) => evt === "pointermove")).toHaveLength(1);

    rel1();
    rel2();
    expect(isLightListenerAttachedForTest()).toBe(true);
    rel3();
    expect(getLightListenerCountForTest()).toBe(0);
    expect(isLightListenerAttachedForTest()).toBe(false);
  });

  it("throttles pointermove via requestAnimationFrame and updates --mx/--my on hovered card surface", () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: query.includes("hover: hover"),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true,
    }));

    const queuedCbs: FrameRequestCallback[] = [];
    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      queuedCbs.push(cb);
      return 42;
    });

    const card = document.createElement("div");
    card.dataset.lightSurface = "true";
    const child = document.createElement("span");
    card.appendChild(child);
    document.body.appendChild(card);

    vi.spyOn(card, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 50,
      width: 300,
      height: 200,
      right: 400,
      bottom: 250,
      x: 100,
      y: 50,
      toJSON: () => ({}),
    });

    const release = retainLightSurface();

    // Dispatch two rapid pointermoves inside one frame
    for (const [x, y] of [
      [140, 80],
      [220, 130],
    ]) {
      const ev = new Event("pointermove", { bubbles: true }) as PointerEvent;
      Object.defineProperty(ev, "clientX", { value: x });
      Object.defineProperty(ev, "clientY", { value: y });
      Object.defineProperty(ev, "pointerType", { value: "mouse" });
      child.dispatchEvent(ev);
    }

    expect(rafSpy).toHaveBeenCalledTimes(1);
    queuedCbs[0]?.(16);

    expect(card.style.getPropertyValue("--mx")).toBe("120px");
    expect(card.style.getPropertyValue("--my")).toBe("80px");
    expect(card.style.getPropertyValue("--spot-active")).toBe("1");
    expect(document.documentElement.style.getPropertyValue("--light-angle")).toMatch(/^\d+deg$/);
    expect(document.documentElement.style.getPropertyValue("--hero-px")).toMatch(/px$/);

    release();
    card.remove();
  });
});
