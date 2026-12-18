import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PerfDebugOverlay } from "../features/dev/PerfDebugOverlay";
import { frameBudget } from "./frameBudget";

describe("frameBudget", () => {
  afterEach(() => {
    cleanup();
    frameBudget.resetForTests();
    vi.restoreAllMocks();
  });

  it("toggles dev-only PerfDebugOverlay via Alt+Shift+P showing active canvases and tier", () => {
    const unreg = frameBudget.registerAnimation("gateway-orb", { priority: 100 });
    render(<PerfDebugOverlay />);
    expect(screen.queryByTestId("perf-debug-overlay")).not.toBeInTheDocument();

    act(() => {
      fireEvent.keyDown(window, { altKey: true, shiftKey: true, key: "P" });
    });
    const panel = screen.getByTestId("perf-debug-overlay");
    expect(panel).toBeInTheDocument();
    expect(panel).toHaveTextContent("gateway-orb");
    expect(panel).toHaveTextContent("T0");

    act(() => {
      fireEvent.keyDown(window, { altKey: true, shiftKey: true, key: "P" });
    });
    expect(screen.queryByTestId("perf-debug-overlay")).not.toBeInTheDocument();
    act(() => {
      unreg();
    });
  });

  it("steps quality down when p95 > 20 ms for 2 s and recovers after 10 calm seconds", () => {
    expect(frameBudget.getSnapshot().qualityTier).toBe(0);

    // 100 samples of 25 ms = 2500 ms over budget (> 20 ms p95 for > 2000 ms)
    for (let i = 0; i < 100; i += 1) {
      frameBudget.pushSample(25);
    }
    expect(frameBudget.getSnapshot().qualityTier).toBe(1);
    expect(frameBudget.getSnapshot().adaptiveDprScale).toBeLessThan(1);
    expect(frameBudget.getSnapshot().particleScale).toBe(0.5);

    // Step-down cascade: shader/prism res -> particles -> refraction -> parallax -> glow blur
    for (let step = 2; step <= 5; step += 1) {
      for (let i = 0; i < 100; i += 1) {
        frameBudget.pushSample(26);
      }
      expect(frameBudget.getSnapshot().qualityTier).toBe(step);
    }
    expect(frameBudget.getSnapshot().refraction).toBe(false);
    expect(frameBudget.getSnapshot().parallax).toBe(false);
    expect(frameBudget.getSnapshot().glowBlurPx).toBe(8);

    // Hysteresis band (16.5..20 ms): 18 ms frames must NOT flicker or recover prematurely
    for (let i = 0; i < 120; i += 1) {
      frameBudget.pushSample(18);
    }
    expect(frameBudget.getSnapshot().qualityTier).toBe(5);

    // 850 samples of 16 ms (> 10 s calm after draining window) triggers recovery step-up
    const prevTier = frameBudget.getSnapshot().qualityTier;
    for (let i = 0; i < 850; i += 1) {
      frameBudget.pushSample(16);
    }
    expect(frameBudget.getSnapshot().qualityTier).toBeLessThan(prevTier);
  });

  it("arbitrates heavy canvases when busy and prioritizes GatewayOrb over Aurora", () => {
    const unregOrb = frameBudget.registerAnimation("gateway-orb", {
      priority: 100,
      heavyCanvas: true,
    });
    const unregAurora = frameBudget.registerAnimation("aurora-shader", {
      priority: 40,
      heavyCanvas: true,
    });

    expect(frameBudget.isHeavyCanvasAllowed("gateway-orb")).toBe(true);
    expect(frameBudget.isHeavyCanvasAllowed("aurora-shader")).toBe(true);

    // Push slow frames to enter busy mode
    for (let i = 0; i < 100; i += 1) {
      frameBudget.pushSample(26);
    }
    expect(frameBudget.getSnapshot().busy).toBe(true);
    expect(frameBudget.isHeavyCanvasAllowed("gateway-orb")).toBe(true);
    expect(frameBudget.isHeavyCanvasAllowed("aurora-shader")).toBe(false);

    unregOrb();
    unregAurora();
  });
});
