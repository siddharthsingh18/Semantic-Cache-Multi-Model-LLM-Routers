import { describe, expect, it } from "vitest";
import { benchmarksResponseSchema, type BenchmarksResponse } from "./schemas";
import {
  computeParetoFrontier,
  selectCacheAblationPanels,
  selectLiveTelemetryPanels,
  selectPublicRouterPanels,
  selectSimulatedPanels,
  selectThroughputPanels,
  wilsonCi95,
} from "./selectors";

function makeFixtureBenchmarks(): BenchmarksResponse {
  const emptySource = (file: string, simulated = false, measured_on = "public_data") => ({
    data: null,
    simulated,
    measured_on,
    n: null,
    file,
    updated_at: "2026-12-19T00:00:00Z",
    error: "File not found",
  });

  return benchmarksResponseSchema.parse({
    generated_at: "2026-12-19T00:00:00Z",
    machine_specs: { cpu: "Apple M5", cpu_cores: 10, ram_gb: 16, python: "3.14.6" },
    sources: {
      simulated_eval: {
        ...emptySource("eval/results.json", true, "simulated"),
        n: 3000,
        error: null,
        data: {
          n_requests: 3000,
          configs: {
            "Always large model": {
              cost_per_1k: 5.3,
              accuracy: 0.95,
              p50_ms: 2800,
              p95_ms: 7500,
              cache_hit_rate: 0,
            },
            "Router + cache + slot guard": {
              cost_per_1k: 0.53,
              accuracy: 0.954,
              p50_ms: 4.5,
              p95_ms: 6000,
              cache_hit_rate: 0.87,
              wrong_cache_hits: 0,
            },
          },
          warmup: [
            { n: 10, hit_rate: 0.1 },
            { n: 1000, hit_rate: 0.74 },
          ],
          cache_sweep: {
            thresholds: [0.5, 0.8],
            guard: { hit_rate: [0.89, 0.87], wrong_hits: [0, 0], accuracy: [0.958, 0.954] },
            no_guard: { hit_rate: [0.98, 0.95], wrong_hits: [1400, 1160], accuracy: [0.49, 0.58] },
          },
        },
      },
      embedder_pairs: {
        ...emptySource("eval/embedder_results.json"),
        n: 207,
        error: null,
        data: {
          n_test: 207,
          embedders: {
            "all-MiniLM-L6-v2": {
              test_ablation: {
                no_guard: {
                  threshold: 0.3,
                  precision: 0.5,
                  recall: 1.0,
                  f1: 0.66,
                  wrong_hits: 100,
                  tp: 100,
                  fp: 100,
                  fn: 0,
                },
                "stage1+stage2": {
                  threshold: 0.3,
                  precision: 0.99,
                  precision_ci95: [0.941, 0.998],
                  recall: 0.94,
                  recall_ci95: [0.872, 0.971],
                  f1: 0.963,
                  wrong_hits: 1,
                  latency: { mean_ms: 5.7, p50_ms: 5.5, p95_ms: 7.6 },
                },
              },
            },
          },
        },
      },
      public_router: {
        ...emptySource("eval/public_router_results.json"),
        n: 400,
        error: null,
        data: {
          splits: { train: 800, val: 400, test: 400 },
          any_router_beats_random_with_ci: false,
          test_summary: {
            always_large: {
              accuracy: 0.735,
              cost_per_1k: 1.22,
              large_share: 1.0,
              accuracy_ci95: [0.69, 0.775],
            },
            oracle: {
              accuracy: 0.805,
              cost_per_1k: 0.57,
              large_share: 0.36,
              accuracy_ci95: [0.765, 0.842],
            },
            embedding_logreg: {
              accuracy: 0.715,
              cost_per_1k: 1.18,
              large_share: 0.935,
              accuracy_ci95: [0.668, 0.758],
              vs_random_diff_ci95: {
                mean_diff: -0.001,
                ci_low: -0.016,
                ci_high: 0.013,
                beats_random_with_ci: false,
              },
            },
            random_at_embedding_logreg_share: {
              accuracy: 0.716,
              cost_per_1k: 1.15,
              large_share: 0.935,
            },
          },
        },
      },
      http_batching: {
        ...emptySource("eval/http_batching_results.json", false, "live_hardware"),
        n: 400,
        error: null,
        data: {
          asgi: {
            sync: {
              "64": {
                requests: 400,
                concurrency: 64,
                ok: 400,
                errors: 0,
                elapsed_s: 1.5,
                throughput_rps: 269,
                p50_ms: 232,
                p95_ms: 244,
              },
            },
            pool: {
              "64": {
                requests: 400,
                concurrency: 64,
                ok: 400,
                errors: 0,
                elapsed_s: 0.5,
                throughput_rps: 790.7,
                p50_ms: 67.5,
                p95_ms: 156.4,
              },
            },
          },
        },
      },
      load_c1: emptySource("eval/load_c1.json", false, "live_hardware"),
      load_c8: emptySource("eval/load_c8.json", false, "live_hardware"),
      load_c64: emptySource("eval/load_c64.json", false, "live_hardware"),
      router_training: emptySource("models/training.json", true, "simulated"),
    },
  });
}

describe("analytics selectors and math helpers", () => {
  it("computes Wilson 95% intervals cleanly and handles missing CI fallbacks", () => {
    const ci = wilsonCi95(91, 92);
    expect(ci).not.toBeNull();
    expect(ci![0]).toBeGreaterThan(0.93);
    expect(ci![1]).toBeLessThanOrEqual(1);
    expect(wilsonCi95(0, 0)).toBeNull();

    const cachePanels = selectCacheAblationPanels(makeFixtureBenchmarks());
    const minilmNoGuard = cachePanels.precisionGroups[0].items.find((i) => i.label === "No guard");
    expect(minilmNoGuard?.ciLow).toBeDefined();
    expect(minilmNoGuard?.ciHigh).toBeDefined();
    expect(cachePanels.meta.badge).toBe("Measured (public data)");
    expect(cachePanels.meta.takeaway).toContain("100 to 1");
  });

  it("extracts Pareto frontier and enforces honest not-better-than-random labels", () => {
    const frontier = computeParetoFrontier([
      { x: 1, y: 80 },
      { x: 2, y: 75 },
      { x: 3, y: 85 },
    ]);
    expect(frontier.map((p) => p.x)).toEqual([1, 3]);

    const pub = selectPublicRouterPanels(makeFixtureBenchmarks());
    expect(pub.meta.badge).toBe("Experimental");
    expect(pub.randomComparisonDumbbells[0].statusText).toBe("not better than random");
    expect(pub.randomComparisonDumbbells[0].neutral).toBe(true);

    const sim = selectSimulatedPanels(makeFixtureBenchmarks());
    expect(sim.meta.badge).toBe("Simulated");
    expect(sim.meta.takeaway).toContain("90.0%");

    const tp = selectThroughputPanels(makeFixtureBenchmarks());
    expect(tp.meta.takeaway).toContain("2.94x");
    expect(tp.meta.footnote).toContain("Apple M5");
  });

  it("handles missing benchmarks and builds live telemetry waterfall & stacked bins", () => {
    expect(selectCacheAblationPanels(undefined).meta.takeaway).toBeNull();
    const live = selectLiveTelemetryPanels(
      {
        n: 100,
        cost: 0.2,
        baseline: 1.0,
        baseline_cost_estimated: true,
        savings: 0.8,
        hit_rate: 0.75,
        p50: 4,
        p95: 400,
        accuracy: null,
        accuracy_estimate: { estimate: 0.85, sample_size: 20, ci95: [0.64, 0.95] },
        split: { cache: 75, small: 15, large: 10 },
        wrong_cache_hits: null,
        blocked: 3,
        cache_errors: 0,
        cum_cost: [0.2],
        cum_base: [1.0],
        latencies: [4, 400],
        guard: true,
      },
      [
        {
          question: "q1",
          qid: null,
          difficulty: null,
          ts: 1,
          response_id: "r1",
          cache_entry_id: "e1",
          tenant_id: "default",
          model: "cache",
          provider_model: null,
          finish_reason: "stop",
          p_hard: 0.15,
          answer: "a",
          correct: null,
          cost_usd: 0,
          baseline_cost_usd: 0.01,
          baseline_cost_estimated: true,
          tokens_estimated: false,
          latency_ms: 4,
          input_tokens: 10,
          output_tokens: 5,
          cache_hit: true,
          wrong_cache_hit: null,
          attempts: [],
          cache_similarity: 0.92,
          cache_reason: "hit",
        },
      ],
      { mode: "live", guard: true, cache_threshold: 0.52, router_threshold: 0.5, tiers: [] },
    );
    expect(live.meta.badge).toBe("Measured (live)");
    expect(live.costWaterfall).toHaveLength(4);
    expect(live.pHardBins[0].segments[0].value).toBe(1);
    expect(live.similarityScatter).toHaveLength(1);
    expect(live.shadowEstimate?.estimate).toBe(0.85);
  });
});
