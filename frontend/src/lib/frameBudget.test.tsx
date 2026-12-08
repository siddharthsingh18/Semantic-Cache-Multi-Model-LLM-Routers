import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PerfDebugOverlay } from "../components/PerfDebugOverlay";
import {
  DEGRADE_HOLD_MS,
  getFrameBudgetSnapshot,
  RECOVER_CALM_MS,
  recordFrameSample,
  resetFrameBudgetForTest,
  setAnimationActive,
  setPageBusySource,
  syncEnvironmentHintsForTest,
  useHeavyCanvasSlot,
} from "./frameBudget";

function stubMedia({
  reducedMotion = false,
  reducedData = false,
}: {
  reducedMotion?: boolean;
  reducedData?: boolean;
}) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches:
      (query.includes("prefers-reduced-motion") && reducedMotion) ||
      (query.includes("prefers-reduced-data") && reducedData),
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function HeavyCanvasProbe({ id, priority }: { id: string; priority: number }) {
  const permitted = useHeavyCanvasSlot(id, { priority, enabled: true });
  return <div data-permitted={permitted ? "true" : "false"} data-testid={`canvas-${id}`} />;
}

describe("FrameBudget service & PerfDebugOverlay", () => {
  beforeEach(() => {
    stubMedia({ reducedMotion: false, reducedData: false });
    vi.stubGlobal("navigator", { connection: { saveData: false } });
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    resetFrameBudgetForTest();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetFrameBudgetForTest();
  });

  it("lowers quality in 4 steps when p95 > 20ms for 2s each, then recovers after 10 calm seconds per step", () => {
    expect(getFrameBudgetSnapshot().step).toBe(4);
    expect(getFrameBudgetSnapshot().particleMultiplier).toBe(1);
    expect(getFrameBudgetSnapshot().shaderResolutionScale).toBe(1);
    expect(getFrameBudgetSnapshot().glowBlurEnabled).toBe(true);
    expect(getFrameBudgetSnapshot().parallaxEnabled).toBe(true);

    const pumpFrames = (deltaMs: number, totalMs: number) => {
      const count = Math.ceil(totalMs / deltaMs);
      for (let i = 0; i < count; i += 1) {
        recordFrameSample(deltaMs);
      }
    };

    // Prime window so p95 > 20ms before counting 2000ms sustain
    pumpFrames(26, 260);
    // Step 4 -> 3 (lower particle counts) after 2s > 20ms
    pumpFrames(26, DEGRADE_HOLD_MS);
    let snap = getFrameBudgetSnapshot();
    expect(snap.step).toBe(3);
    expect(snap.particleMultiplier).toBe(0.5);
    expect(snap.shaderResolutionScale).toBe(1);

    // Step 3 -> 2 (lower shader resolution) after another 2s
    pumpFrames(26, DEGRADE_HOLD_MS);
    snap = getFrameBudgetSnapshot();
    expect(snap.step).toBe(2);
    expect(snap.shaderResolutionScale).toBe(0.5);
    expect(snap.glowBlurEnabled).toBe(true);

    // Step 2 -> 1 (disable glow blur) after another 2s
    pumpFrames(26, DEGRADE_HOLD_MS);
    snap = getFrameBudgetSnapshot();
    expect(snap.step).toBe(1);
    expect(snap.glowBlurEnabled).toBe(false);
    expect(document.documentElement.dataset.qualityBlur).toBe("reduced");
    expect(snap.parallaxEnabled).toBe(true);

    // Step 1 -> 0 (disable parallax) after another 2s
    pumpFrames(26, DEGRADE_HOLD_MS);
    snap = getFrameBudgetSnapshot();
    expect(snap.step).toBe(0);
    expect(snap.parallaxEnabled).toBe(false);
    expect(document.documentElement.dataset.qualityParallax).toBe("off");

    // Flush window with calm 16ms frames, then wait < 10s -> still at step 0
    pumpFrames(16, 1600);
    pumpFrames(16, 5000);
    expect(getFrameBudgetSnapshot().step).toBe(0);

    // Complete 10s calm -> recovers by 1 step (0 -> 1)
    pumpFrames(16, 5200);
    expect(getFrameBudgetSnapshot().step).toBe(1);

    // Another 10s calm -> recovers step 1 -> 2 -> 3 -> 4
    pumpFrames(16, RECOVER_CALM_MS + 100);
    expect(getFrameBudgetSnapshot().step).toBe(2);
    pumpFrames(16, RECOVER_CALM_MS + 100);
    expect(getFrameBudgetSnapshot().step).toBe(3);
    pumpFrames(16, RECOVER_CALM_MS + 100);
    expect(getFrameBudgetSnapshot().step).toBe(4);
  });

  it("respects prefers-reduced-motion, prefers-reduced-data, save-data, and tab hidden", () => {
    stubMedia({ reducedData: true });
    syncEnvironmentHintsForTest();
    let snap = getFrameBudgetSnapshot();
    expect(snap.reducedData).toBe(true);
    expect(snap.step).toBeLessThanOrEqual(1);
    expect(snap.glowBlurEnabled).toBe(false);

    stubMedia({ reducedData: false });
    vi.stubGlobal("navigator", { connection: { saveData: true } });
    syncEnvironmentHintsForTest();
    snap = getFrameBudgetSnapshot();
    expect(snap.saveData).toBe(true);
    expect(snap.step).toBeLessThanOrEqual(1);

    stubMedia({ reducedMotion: true });
    vi.stubGlobal("navigator", { connection: { saveData: false } });
    syncEnvironmentHintsForTest();
    snap = getFrameBudgetSnapshot();
    expect(snap.reducedMotion).toBe(true);
    expect(snap.parallaxEnabled).toBe(false);
    expect(snap.activeHeavyCanvas).toBeNull();

    stubMedia({ reducedMotion: false });
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    syncEnvironmentHintsForTest();
    snap = getFrameBudgetSnapshot();
    expect(snap.tabHidden).toBe(true);
    expect(snap.fps).toBe(0);
    expect(snap.activeHeavyCanvas).toBeNull();
  });

  it("allows only one heavy canvas to animate at a time when page is busy", () => {
    render(
      <div>
        <HeavyCanvasProbe id="aurora-bg" priority={10} />
        <HeavyCanvasProbe id="gateway-orb" priority={20} />
      </div>,
    );

    // Calm / idle -> both can animate
    expect(screen.getByTestId("canvas-aurora-bg")).toHaveAttribute("data-permitted", "true");
    expect(screen.getByTestId("canvas-gateway-orb")).toHaveAttribute("data-permitted", "true");

    // Busy -> only highest-priority canvas ("gateway-orb") is permitted
    act(() => {
      setPageBusySource("scroll-test", true);
    });
    expect(screen.getByTestId("canvas-aurora-bg")).toHaveAttribute("data-permitted", "false");
    expect(screen.getByTestId("canvas-gateway-orb")).toHaveAttribute("data-permitted", "true");

    act(() => {
      setPageBusySource("scroll-test", false);
    });
    expect(screen.getByTestId("canvas-aurora-bg")).toHaveAttribute("data-permitted", "true");
  });

  it("toggles hidden PerfDebugOverlay on Alt+Shift+D and displays live FPS, tier, and active animations", () => {
    setAnimationActive("aurora-webgl", true);
    setAnimationActive("gateway-orb-3d", true);

    render(<PerfDebugOverlay />);
    expect(screen.queryByTestId("perf-debug-overlay")).toBeNull();

    fireEvent.keyDown(window, { altKey: true, shiftKey: true, code: "KeyD" });
    const overlay = screen.getByTestId("perf-debug-overlay");
    expect(overlay).toBeInTheDocument();
    expect(screen.getByTestId("debug-fps").textContent).toMatch(/fps/);
    expect(screen.getByTestId("debug-p95").textContent).toMatch(/ms/);
    expect(screen.getByTestId("debug-tier").textContent).toContain("4/4");
    expect(screen.getByTestId("debug-animations").textContent).toContain("aurora-webgl");
    expect(screen.getByTestId("debug-animations").textContent).toContain("gateway-orb-3d");
    expect(screen.getByTestId("debug-blur-count").textContent).toContain("/3");

    fireEvent.keyDown(window, { altKey: true, shiftKey: true, code: "KeyD" });
    expect(screen.queryByTestId("perf-debug-overlay")).toBeNull();
  });
});
