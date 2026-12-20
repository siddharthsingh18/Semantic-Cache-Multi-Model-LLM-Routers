import { describe, expect, it } from "vitest";
import { makeLogRow, TEST_BENCHMARKS, TEST_CONFIG, TEST_STATS } from "./analyticsFixtures";
import { decimateMinMax } from "./analyticsStore";
import { selectCacheTabData } from "./cacheSelectors";
import { selectLiveTabData } from "./liveSelectors";
import { selectRouterTabData } from "./routerSelectors";
import { selectSystemTabData } from "./systemSelectors";

describe("decimateMinMax & tab selectors", () => {
  it("decimateMinMax downsamples >2000 points while keeping boundaries and peaks", () => {
    const dense = Array.from({ length: 3500 }, (_, i) => ({
      x: i,
      y: i === 1234 ? 999 : i === 2500 ? -888 : Math.sin(i / 20),
    }));
    const out = decimateMinMax(dense, 2000);
    expect(out.length).toBeLessThanOrEqual(2000);
    expect(out[0]).toEqual(dense[0]);
    expect(out[out.length - 1]).toEqual(dense[dense.length - 1]);
    expect(out.some((p) => p.y === 999)).toBe(true);
    expect(out.some((p) => p.y === -888)).toBe(true);
  });

  it("selectLiveTabData bins similarity/p_hard, builds cache vs model ECDF, and flags collecting shadow samples", () => {
    const out = selectLiveTabData(
      TEST_STATS,
      [
        makeLogRow({
          question: "q1",
          model: "cache",
          p_hard: 0.1,
          latency_ms: 3,
          cache_hit: true,
          cache_similarity: 0.92,
          response_id: "r1",
        }),
        makeLogRow({
          question: "q2",
          model: "small",
          p_hard: 0.35,
          cost_usd: 0.002,
          latency_ms: 18,
          cache_similarity: 0.84,
          cache_reason: "blocked by slot guard",
          ts: 2000,
          response_id: "r2",
        }),
        makeLogRow({
          question: "q3",
          model: "large",
          p_hard: 0.85,
          cost_usd: 0.008,
          baseline_cost_usd: 0.01,
          latency_ms: 42,
          cache_similarity: 0.45,
          ts: 3000,
          response_id: "r3",
        }),
      ],
      TEST_CONFIG,
    );
    expect(out.meta.badge).toBe("Measured (live)");
    expect(out.similarityThresholdLabel).toBe("0.8–.9");
    expect(out.routerThresholdLabel).toBe("0.4–.6");
    expect(out.latencyEcdfSeries).toHaveLength(2);
    expect(out.cumCostSeries[1].points[2].ciHigh).toBeCloseTo(0.05);
    expect(out.shadow.collecting).toBe(true);
  });

  it("selectCacheTabData, selectRouterTabData, and selectSystemTabData compute honest takeaways, filters, and deltas", () => {
    const cache = selectCacheTabData(TEST_BENCHMARKS, {
      embedder: "all-MiniLM-L6-v2",
      guard: "all",
    });
    expect(cache.guardWaterfall.map((w) => w.delta)).toEqual([15, -12, -2, 1]);
    expect(cache.fastestConfig?.embedder).toBe("tfidf");
    expect(cache.bestAtTarget?.embedder).toBe("all-MiniLM-L6-v2");

    const router = selectRouterTabData(TEST_BENCHMARKS, { router: "all", source: "all" });
    expect(router.meta.badge).toBe("Experimental");
    expect(router.paretoPoints.some((p) => p.hollow)).toBe(true);
    expect(router.forestItems[0].statusText).toBe("not distinguishable from random");
    expect(router.overfitNotes[0]).toMatch(/isotonic overfit gap/);

    const sys = selectSystemTabData(TEST_BENCHMARKS, "http");
    expect(sys.measuredMeta.badge).toBe("Measured (live)");
    expect(sys.simMeta.badge).toBe("Simulated");
    expect(sys.warmupMarkers).toHaveLength(3);
    expect(sys.httpBatchingGroups[1].items[1].statusText).toBe("1.95x vs sync");
    expect(sys.scaleCompareGroups).toHaveLength(1);
    expect(sys.scaleTakeaway).toContain("896.2 req/s");
    expect(sys.annMaxN).toBe(1000000);
    expect(sys.annRecallTakeaway).toContain("99.70% recall@5");
    expect(sys.onnxLatencyGroups).toHaveLength(2);
    expect(sys.onnxTakeaway).toContain("passes <=1 pp gate");
  });
});
