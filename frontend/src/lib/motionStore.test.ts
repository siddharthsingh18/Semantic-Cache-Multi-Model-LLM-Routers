import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getEffectiveMotionMode,
  refreshOsReducedMotion,
  resetMotionOverrideForTests,
  setMotionOverride,
} from "./motionStore";

describe("motionStore", () => {
  afterEach(() => {
    resetMotionOverrideForTests();
    vi.restoreAllMocks();
  });

  it("tracks OS prefers-reduced-motion by default and allows Full / Reduced / Off override", () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    refreshOsReducedMotion();
    expect(getEffectiveMotionMode()).toBe("reduced");

    setMotionOverride("full");
    expect(getEffectiveMotionMode()).toBe("full");
    expect(document.documentElement.dataset.motion).toBe("full");

    setMotionOverride("off");
    expect(getEffectiveMotionMode()).toBe("off");
    expect(document.documentElement.dataset.motion).toBe("off");

    setMotionOverride(null);
    expect(getEffectiveMotionMode()).toBe("reduced");
  });
});
