import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BrandIllustration,
  type BrandIllustrationVariant,
  EmptyState,
  ErrorState,
} from "../components";
import { detectNewMilestone, resetMilestonesForTests } from "./milestones";
import { resetStartupSequenceForTests, useStartupSequence } from "./startupSequence";
import type { StatsPopulatedResponse } from "./types";

const SAMPLE_STATS: StatsPopulatedResponse = {
  n: 60,
  cost: 0.4,
  baseline: 2.0,
  baseline_cost_estimated: false,
  savings: 0.8,
  hit_rate: 0.85,
  hit_series: [0.6, 0.85],
  p50: 4,
  p95: 220,
  accuracy: 0.94,
  split: { cache: 51, small: 6, large: 3 },
  wrong_cache_hits: 0,
  blocked: 2,
  cache_errors: 0,
  cum_cost: [0.4],
  cum_base: [2.0],
  latencies: [4, 220],
  guard: true,
};

describe("Step 29 illustrations, milestones, and startup choreography", () => {
  afterEach(() => {
    cleanup();
    resetMilestonesForTests();
    resetStartupSequenceForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("renders all five original brand SVG illustrations cleanly", () => {
    const variants: BrandIllustrationVariant[] = [
      "empty-dashboard",
      "no-log-rows",
      "offline",
      "server-error",
      "unauthorised",
    ];
    for (const v of variants) {
      const { container } = render(<BrandIllustration label={v} variant={v} />);
      expect(container.querySelector(`[data-illustration="${v}"]`)).toBeInTheDocument();
    }

    render(<EmptyState description="Nothing here yet" illustration="no-log-rows" title="Empty" />);
    render(<ErrorState message="Network timeout unreachable" title="Connection lost" />);
    expect(document.querySelector('[data-illustration="offline"]')).toBeInTheDocument();
  });

  it("fires hit-rate and savings milestones once per session and never on reduced motion", () => {
    expect(detectNewMilestone(0.2, 0.5, SAMPLE_STATS, true)).toBeNull();

    const first = detectNewMilestone(0.2, 0.5, SAMPLE_STATS, false);
    expect(first?.id).toBe("hit-rate-80");

    // Second crossing of 80% hit rate should NOT re-fire hit-rate-80; falls through to $1 saved
    const second = detectNewMilestone(0.2, 0.5, SAMPLE_STATS, false);
    expect(second?.id).toBe("saved-1");

    // Same thresholds already seen must remain silent
    expect(detectNewMilestone(0.2, 0.5, SAMPLE_STATS, false)).toBeNull();
  });

  it("completes startup sequence under 1.2 s and supports immediate skipping", () => {
    vi.useFakeTimers();
    window.matchMedia = vi.fn().mockImplementation(() => ({
      matches: false,
      media: "",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    const { result, unmount } = renderHook(() => useStartupSequence());
    expect(result.current.active).toBe(true);
    expect(result.current.phase).toBe("logo");

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current.phase).toBe("headline");

    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(result.current.phase).toBe("cards");

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current.phase).toBe("done");
    expect(result.current.active).toBe(false);
    unmount();

    resetStartupSequenceForTests();
    const hook2 = renderHook(() => useStartupSequence());
    expect(hook2.result.current.active).toBe(true);
    act(() => {
      hook2.result.current.skip();
    });
    expect(hook2.result.current.active).toBe(false);
    hook2.unmount();

    resetStartupSequenceForTests();
    const hook3 = renderHook(() => useStartupSequence());
    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(hook3.result.current.phase).toBe("done");
    expect(screen.queryByTestId("startup-sequence")).not.toBeInTheDocument();
    hook3.unmount();

    // Returning visit within 24 hours uses compressed 400 ms entrance cadence
    window.sessionStorage.removeItem("oriel.gateway.startup_seen.v1");
    document.cookie = `oriel_visit=${String(Date.now() - 60_000)}; Max-Age=86400; Path=/; SameSite=Lax`;
    const hookRepeat = renderHook(() => useStartupSequence());
    expect(hookRepeat.result.current.mode).toBe("repeat");
    act(() => {
      vi.advanceTimersByTime(420);
    });
    expect(hookRepeat.result.current.phase).toBe("done");
    hookRepeat.unmount();
  });
});
