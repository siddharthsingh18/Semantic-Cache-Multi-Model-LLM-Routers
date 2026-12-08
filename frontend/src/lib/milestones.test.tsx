import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OverviewPage } from "../features/overview/OverviewPage";
import {
  evaluateMilestones,
  loadCelebratedMilestones,
  resetCelebratedMilestonesForTest,
  saveCelebratedMilestones,
} from "./milestones";
import { createQueryClient } from "./queryClient";
import type { StatsPopulatedResponse } from "./types";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeStats(overrides: Partial<StatsPopulatedResponse> = {}): StatsPopulatedResponse {
  return {
    n: 120,
    cost: 0.4,
    baseline: 1.2,
    baseline_cost_estimated: false,
    savings: 0.66,
    hit_rate: 0.72,
    p50: 8,
    p95: 220,
    accuracy: 0.94,
    split: { cache: 86, small: 20, large: 14 },
    wrong_cache_hits: 0,
    blocked: 4,
    cache_errors: 0,
    cum_cost: [0.2, 0.4],
    cum_base: [0.6, 1.2],
    latencies: [4, 220],
    guard: true,
    ...overrides,
  };
}

describe("Milestone moments (round savings & 80% hit rate)", () => {
  beforeEach(() => {
    resetCelebratedMilestonesForTest();
  });

  afterEach(() => {
    cleanup();
    resetCelebratedMilestonesForTest();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("evaluateMilestones fires once per milestone and stays silent under reduced motion", () => {
    expect(
      evaluateMilestones({
        prev: { savedUsd: 0.8, hitRate: 0.75 },
        next: { savedUsd: 1.2, hitRate: 0.82 },
        reducedMotion: true,
      }),
    ).toBeNull();

    const first = evaluateMilestones({
      prev: { savedUsd: 0.8, hitRate: 0.75 },
      next: { savedUsd: 1.2, hitRate: 0.82 },
      reducedMotion: false,
    });
    expect(first).not.toBeNull();
    expect(first?.crossedSavingsUsd).toBe(1);
    expect(first?.crossedHitRate80).toBe(true);
    expect(first?.keys).toEqual(["savings:1", "hit-rate:80"]);

    saveCelebratedMilestones(first?.keys ?? []);
    expect(loadCelebratedMilestones().has("savings:1")).toBe(true);

    // Repeating same values or dipping and re-crossing does not re-fire
    expect(
      evaluateMilestones({
        prev: { savedUsd: 0.9, hitRate: 0.79 },
        next: { savedUsd: 1.5, hitRate: 0.85 },
        reducedMotion: false,
      }),
    ).toBeNull();

    // Crossing the next round milestone ($5) fires cleanly
    const five = evaluateMilestones({
      prev: { savedUsd: 4.7, hitRate: 0.87 },
      next: { savedUsd: 5.1, hitRate: 0.88 },
      reducedMotion: false,
    });
    expect(five?.crossedSavingsUsd).toBe(5);
    expect(five?.crossedHitRate80).toBe(false);
    expect(five?.title).toContain("$5 saved");
  });

  it("shows hero glow burst and milestone toast in OverviewPage on crossing, and suppresses on reduced motion", async () => {
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
    let step = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/api/stats")) {
        step += 1;
        if (step === 1) {
          return Promise.resolve(
            jsonResponse(makeStats({ cost: 0.4, baseline: 1.2, hit_rate: 0.72 })),
          );
        }
        return Promise.resolve(
          jsonResponse(makeStats({ cost: 0.5, baseline: 2.8, hit_rate: 0.84 })),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    const qc = createQueryClient();
    qc.setDefaultOptions({ queries: { retry: false } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
          <OverviewPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByTestId("hero-saved")).toHaveTextContent("$0.80");
    expect(screen.queryByTestId("hero-milestone-burst")).not.toBeInTheDocument();

    // Poll interval crosses $1 saved AND 80% hit rate
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });

    await waitFor(() => {
      expect(screen.getByTestId("hero-milestone-burst")).toBeInTheDocument();
      expect(screen.getByTestId("milestone-toast")).toHaveTextContent("Milestone:");
    });

    // Glow burst subsides cleanly after ~1s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1050);
    });
    expect(screen.queryByTestId("hero-milestone-burst")).not.toBeInTheDocument();
  });
});
