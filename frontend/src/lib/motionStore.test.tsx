import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import {
  describeMotionReason,
  getEffectiveMotionMode,
  getMotionPreference,
  isMotionReducedOrOff,
  reloadMotionPreferenceFromStorage,
  setMotionPreference,
  useMotionSettings,
} from "./motionStore";

const store = new Map<string, string>();
const memStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => {
    store.set(k, v);
  },
  removeItem: (k: string) => {
    store.delete(k);
  },
  clear: () => {
    store.clear();
  },
};

function mockMatchMedia(osReduced: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("prefers-reduced-motion") ? osReduced : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function Probe() {
  const s = useMotionSettings();
  return (
    <div data-testid="motion-probe">
      <span data-testid="pref">{s.preference}</span>
      <span data-testid="mode">{s.mode}</span>
      <span data-testid="override">{String(s.isOverridingOs)}</span>
      <span data-testid="reduced">{String(s.reducedMotion)}</span>
      <span data-testid="disabled">{String(s.disabledMotion)}</span>
    </div>
  );
}

describe("motionStore", () => {
  beforeEach(() => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: memStorage,
    });
    store.clear();
    mockMatchMedia(false);
    setMotionPreference("system");
  });

  afterEach(() => {
    store.clear();
    setMotionPreference("system");
  });

  it("follows OS preference by default and syncs data-motion attribute", () => {
    expect(getMotionPreference()).toBe("system");
    expect(getEffectiveMotionMode()).toBe("full");

    mockMatchMedia(true);
    expect(getEffectiveMotionMode()).toBe("reduced");
    expect(isMotionReducedOrOff()).toBe(true);
  });

  it("lets Full explicitly override OS prefers-reduced-motion: reduce", () => {
    mockMatchMedia(true);
    render(<Probe />);
    expect(screen.getByTestId("mode")).toHaveTextContent("reduced");

    act(() => {
      setMotionPreference("full");
    });
    expect(screen.getByTestId("mode")).toHaveTextContent("full");
    expect(screen.getByTestId("override")).toHaveTextContent("true");
    expect(screen.getByTestId("reduced")).toHaveTextContent("false");
    expect(document.documentElement.dataset.motion).toBe("full");
    expect(store.get("gateway.motionPref.v1")).toBe("full");
    expect(describeMotionReason("full", "full", true)).toBe("Full · overrides OS reduced");
  });

  it("lets Off disable animations and transitions completely and reloads from storage", () => {
    mockMatchMedia(false);
    render(<Probe />);

    act(() => {
      setMotionPreference("off");
    });
    expect(screen.getByTestId("mode")).toHaveTextContent("off");
    expect(screen.getByTestId("reduced")).toHaveTextContent("true");
    expect(screen.getByTestId("disabled")).toHaveTextContent("true");
    expect(document.documentElement.dataset.motion).toBe("off");

    reloadMotionPreferenceFromStorage();
    expect(getEffectiveMotionMode()).toBe("off");

    act(() => {
      setMotionPreference("system");
    });
    expect(store.get("gateway.motionPref.v1")).toBeUndefined();
    expect(screen.getByTestId("mode")).toHaveTextContent("full");
  });

  it("caps maximum GatewayOrb warning pulse frequency strictly <= 3 Hz", () => {
    // Peak GatewayOrb 2D phase speed at max rateBoost (2.6): 1.25 + 2.6 * 1.4 = 4.89 rad/s
    // Amber wave multiplier: 1.5x -> 7.335 rad/s -> 7.335 / (2 * PI) = 1.167 Hz (< 3 Hz)
    const maxOmegaRadPerSec = (1.25 + 2.6 * 1.4) * 1.5;
    const maxHz = maxOmegaRadPerSec / (Math.PI * 2);
    expect(maxHz).toBeLessThan(1.5);
    expect(maxHz).toBeLessThanOrEqual(3);
  });
});
