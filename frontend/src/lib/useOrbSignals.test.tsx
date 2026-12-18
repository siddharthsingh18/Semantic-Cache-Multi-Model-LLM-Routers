import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractIncrementalEvents,
  filterAndMergeBurstEvents,
  mapSignalsToOrbTargets,
} from "./orbSignalsCore";
import { createInitialOrbSim, stepOrbSimulation, triggerOrbSimEvent } from "./orbSimulation";
import { createQueryClient } from "./queryClient";
import { useOrbSignals } from "./useOrbSignals";
import type { StatsResponse } from "./types";

function Harness({ stats }: { stats?: StatsResponse }) {
  const sig = useOrbSignals({ statsOverride: stats, logsOverride: [], paused: true });
  return (
    <div data-testid="sig">
      {sig.tierShares.cache.toFixed(2)}:{sig.hitRate.toFixed(2)}:{sig.events.length}:
      {sig.latestLabel}
    </div>
  );
}

describe("useOrbSignals & orbSimulation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps requestRate and hitRate cleanly with 0.35-1.1 Hz breath, 0.08-0.2 noise, and <= 25% hit bias", () => {
    const idle = mapSignalsToOrbTargets(0, 0);
    expect(idle.breathRate).toBeCloseTo(0.35, 3);
    expect(idle.noiseSpeed).toBeCloseTo(0.08, 3);
    expect(idle.hitBias).toBe(0);

    const hot = mapSignalsToOrbTargets(120, 1.0);
    expect(hot.breathRate).toBeGreaterThan(1.09);
    expect(hot.breathRate).toBeLessThanOrEqual(1.1);
    expect(hot.noiseSpeed).toBeGreaterThan(0.19);
    expect(hot.noiseSpeed).toBeLessThanOrEqual(0.2);
    expect(hot.hitBias).toBe(0.25);
  });

  it("merges bursts faster than 12 events/sec into continuous shimmer rather than overflowing ripples", () => {
    const idRef = { current: 0 };
    const burst = Array.from({ length: 20 }, () => "cache_hit" as const);
    const out = filterAndMergeBurstEvents(burst, [], 5000, idRef);
    expect(out.emitted).toHaveLength(12);
    expect(out.mergedShimmer).toBeGreaterThan(0);

    const prev = {
      n: 10,
      cache: 5,
      blocked: 1,
      large: 2,
      errors: 0,
      lastResponseId: null,
      ts: 1000,
    };
    const inc = extractIncrementalEvents(
      prev,
      {
        n: 14,
        cost: 0.1,
        baseline: 0.8,
        baseline_cost_estimated: false,
        savings: 0.8,
        hit_rate: 0.6,
        p50: 4,
        p95: 100,
        accuracy: 0.9,
        split: { cache: 7, small: 4, large: 3 },
        wrong_cache_hits: 0,
        blocked: 2,
        cache_errors: 0,
        cum_cost: [0.1],
        cum_base: [0.8],
        latencies: [4],
        guard: true,
      },
      [],
      3000,
    );
    expect(inc.events).toEqual(["guard_block", "cache_hit", "large_call"]);
    expect(inc.rawRate).toBe(2);
  });

  it("steps guard crack decay (450 ms), large swell (400+900 ms), error dim (300+600 ms), and wraps 4 ripple slots", () => {
    const simInputs = {
      requestRate: 5,
      hitRate: 0.5,
      shimmerLoad: 0,
      idleBreathRate: 0.35,
      idleNoiseSpeed: 0.08,
      noiseScale: 1.85,
      wobble: 0.075,
      pointSize: 2.45,
      dprScale: 1,
      bloom: 0.6,
      rippleSpeed: 2.1,
      rippleWidth: 0.24,
      rippleLife: 1.6,
      rimStrength: 1.35,
      palette: {
        violet: [0.5, 0.3, 1] as const,
        magenta: [0.8, 0.3, 1] as const,
        teal: [0.2, 0.8, 0.7] as const,
        indigo: [0.3, 0.4, 1] as const,
        amber: [1, 0.7, 0.1] as const,
      },
    };
    const sim = createInitialOrbSim(simInputs);

    triggerOrbSimEvent(sim, "guard_block");
    let u = stepOrbSimulation(sim, simInputs, 0.02);
    expect(u.crack).toBeGreaterThan(0.8);
    for (let i = 0; i < 10; i += 1) u = stepOrbSimulation(sim, simInputs, 0.05);
    expect(u.crack).toBe(0);

    triggerOrbSimEvent(sim, "large_call");
    for (let i = 0; i < 8; i += 1) u = stepOrbSimulation(sim, simInputs, 0.05);
    expect(u.swell).toBeGreaterThan(0.95);
    for (let i = 0; i < 20; i += 1) u = stepOrbSimulation(sim, simInputs, 0.05);
    expect(u.swell).toBe(0);

    triggerOrbSimEvent(sim, "error");
    for (let i = 0; i < 6; i += 1) u = stepOrbSimulation(sim, simInputs, 0.05);
    expect(u.errorDim).toBeCloseTo(0.35, 1);

    for (let k = 0; k < 5; k += 1) triggerOrbSimEvent(sim, "cache_hit");
    expect(sim.nextRippleSlot).toBe(2); // wrapped 4-slot ring buffer after guard + 5 hits
  });

  it("exposes live tierShares and increments events inside React", () => {
    const qc = createQueryClient();
    const s1: StatsResponse = {
      n: 100,
      cost: 0.2,
      baseline: 1.8,
      baseline_cost_estimated: false,
      savings: 0.88,
      hit_rate: 0.8,
      p50: 4,
      p95: 120,
      accuracy: 0.95,
      split: { cache: 80, small: 15, large: 5 },
      wrong_cache_hits: 0,
      blocked: 2,
      cache_errors: 0,
      cum_cost: [0.2],
      cum_base: [1.8],
      latencies: [4],
      guard: true,
    };
    let utils!: ReturnType<typeof render>;
    act(() => {
      utils = render(
        <QueryClientProvider client={qc}>
          <Harness stats={s1} />
        </QueryClientProvider>,
      );
    });
    expect(screen.getByTestId("sig")).toHaveTextContent("0.80:0.80:0:");

    act(() => {
      utils.rerender(
        <QueryClientProvider client={qc}>
          <Harness stats={{ ...s1, n: 101, split: { cache: 81, small: 15, large: 5 } }} />
        </QueryClientProvider>,
      );
    });
    expect(screen.getByTestId("sig")).toHaveTextContent("0.80:0.80:1:Cache hit");
  });
});
