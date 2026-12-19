import { describe, expect, it } from "vitest";
import type { GatewayRecord } from "../../lib/types";
import { decimateMinMax } from "./analyticsStore";
import { selectCacheTabData } from "./cacheSelectors";
import { selectLiveTabData } from "./liveSelectors";
import { selectRouterTabData } from "./routerSelectors";
import type { BenchmarksResponse } from "./schemas";
import { selectSystemTabData } from "./systemSelectors";

const FIXTURE_BENCHMARKS: BenchmarksResponse = {
  generated_at: "2026-12-10T00:00:00Z",
  machine_specs: { cpu: "Apple M5", cpu_cores: 10, ram_gb: 16, python: "3.14" },
  sources: {
    simulated_eval: {
      simulated: true,
      measured_on: "synthetic",
      n: 3000,
      file: "eval/results.json",
      updated_at: "2026-12-01T00:00:00Z",
      error: null,
      data: {
        n_requests: 3000,
        warmup: [
          { n: 10, hit_rate: 0.1 },
          { n: 100, hit_rate: 0.45 },
          { n: 1000, hit_rate: 0.78 },
          { n: 3000, hit_rate: 0.87 },
        ],
        configs: {
          "Always large model": {
            cost_per_1k: 2.0,
            accuracy: 0.96,
            p50_ms: 1200,
            p95_ms: 4000,
            cache_hit_rate: 0,
          },
          "Router + cache + slot guard": {
            cost_per_1k: 0.52,
            accuracy: 0.955,
            p50_ms: 5,
            p95_ms: 3500,
            cache_hit_rate: 0.87,
            wrong_cache_hits: 0,
          },
        },
        multi_seed: {
          "Router + cache + slot guard": {
            cost_per_1k: { mean: 0.52, min: 0.46, max: 0.58 },
            accuracy: { mean: 0.955, min: 0.94, max: 0.965 },
          },
        },
        cache_sweep: {
          thresholds: [0.6, 0.8, 0.9],
          no_guard: {
            hit_rate: [0.9, 0.85, 0.6],
            wrong_hits: [25, 12, 3],
            accuracy: [0.85, 0.9, 0.95],
          },
          guard: {
            hit_rate: [0.88, 0.84, 0.59],
            wrong_hits: [1, 0, 0],
            accuracy: [0.95, 0.96, 0.96],
          },
        },
      },
    },
    embedder_pairs: {
      simulated: false,
      measured_on: "held-out pairs",
      n: 207,
      file: "eval/embedder_results.json",
      updated_at: "2026-12-05T00:00:00Z",
      error: null,
      data: {
        n_test: 207,
        embedders: {
          tfidf: {
            selected: { threshold: 0.3, min_precision_target: 0.99 },
            test_ablation: {
              no_guard: {
                threshold: 0.3,
                precision: 0.82,
                recall: 0.55,
                f1: 0.66,
                wrong_hits: 10,
                tp: 50,
                fp: 10,
                tn: 99,
                fn: 48,
                grey_zone_rate: 0.05,
                latency: { mean_ms: 1.5, p50_ms: 1.2, p95_ms: 2.8 },
              },
              "stage1+stage2": {
                threshold: 0.3,
                precision: 0.99,
                recall: 0.52,
                f1: 0.68,
                wrong_hits: 0,
                tp: 48,
                fp: 0,
                tn: 109,
                fn: 50,
                grey_zone_rate: 0.03,
                latency: { mean_ms: 2.0, p50_ms: 1.8, p95_ms: 3.4 },
              },
            },
          },
          "all-MiniLM-L6-v2": {
            selected: { threshold: 0.52, min_precision_target: 0.99 },
            test_ablation: {
              no_guard: {
                threshold: 0.52,
                precision: 0.85,
                recall: 0.92,
                f1: 0.88,
                wrong_hits: 15,
                tp: 90,
                fp: 15,
                tn: 94,
                fn: 8,
                grey_zone_rate: 0.09,
                latency: { mean_ms: 11, p50_ms: 9.5, p95_ms: 15.2 },
              },
              stage1_only: {
                threshold: 0.52,
                precision: 0.97,
                recall: 0.91,
                f1: 0.94,
                wrong_hits: 3,
                tp: 89,
                fp: 3,
                tn: 106,
                fn: 9,
                grey_zone_rate: 0.07,
                latency: { mean_ms: 12, p50_ms: 10.2, p95_ms: 16.0 },
              },
              "stage1+stage2": {
                threshold: 0.52,
                precision: 0.99,
                recall: 0.9,
                f1: 0.943,
                wrong_hits: 1,
                tp: 88,
                fp: 1,
                tn: 108,
                fn: 10,
                grey_zone_rate: 0.05,
                latency: { mean_ms: 14, p50_ms: 12.1, p95_ms: 21.4 },
              },
            },
          },
        },
      },
    },
    public_router: {
      simulated: false,
      measured_on: "public QA",
      n: 400,
      file: "eval/public_router_results.json",
      updated_at: "2026-12-06T00:00:00Z",
      error: null,
      data: {
        any_router_beats_random_with_ci: false,
        models: { small: "qwen2.5:0.5b", large: "llama3.2:3b" },
        splits: { train: 800, val: 400, test: 400 },
        test_summary: {
          always_small: {
            accuracy: 0.55,
            cost_per_1k: 0.2,
            large_share: 0,
            accuracy_ci95: [0.5, 0.6],
          },
          always_large: {
            accuracy: 0.74,
            cost_per_1k: 1.25,
            large_share: 1,
            accuracy_ci95: [0.69, 0.78],
          },
          oracle: {
            accuracy: 0.88,
            cost_per_1k: 0.62,
            large_share: 0.42,
            accuracy_ci95: [0.84, 0.91],
          },
          embedding_logreg: {
            accuracy: 0.65,
            cost_per_1k: 0.85,
            large_share: 0.6,
            threshold: 0.48,
            brier_score: 0.22,
            log_loss: 0.63,
            accuracy_ci95: [0.6, 0.7],
            cost_per_1k_ci95: [0.8, 0.9],
            vs_random_diff_ci95: {
              mean_diff: 0.004,
              ci_low: -0.04,
              ci_high: 0.05,
              beats_random_with_ci: false,
            },
          },
          random_at_embedding_logreg_share: {
            accuracy: 0.646,
            cost_per_1k: 0.85,
            large_share: 0.6,
          },
        },
        per_source_test: {
          gsm8k: {
            always_small: { accuracy: 0.4, cost_per_1k: 0.2, large_share: 0 },
            embedding_logreg: {
              accuracy: 0.55,
              cost_per_1k: 0.85,
              large_share: 0.6,
              vs_random_diff_ci95: {
                mean_diff: -0.01,
                ci_low: -0.1,
                ci_high: 0.08,
                beats_random_with_ci: false,
              },
            },
          },
        },
        calibration_cv: {
          embedding_logreg: {
            chosen: "platt",
            cv_brier: { none: 0.23, platt: 0.22, isotonic: 0.24 },
            cv_logloss: { none: 0.65, platt: 0.63, isotonic: 0.68 },
            isotonic_overfit_gap: 0.03,
            rejected_isotonic_overfit: true,
          },
        },
        cascade_comparison: {
          embedding_logreg: {
            single_shot: { accuracy: 0.65, cost_per_1k: 0.85, large_share: 0.6 },
            cascade: { accuracy: 0.63, cost_per_1k: 0.82, large_share: 0.55 },
            cascade_wins: false,
          },
        },
        threshold_sweeps: {
          embedding_logreg: [
            { threshold: 0.3, accuracy: 0.7, cost_per_1k: 1.1, large_share: 0.85 },
            { threshold: 0.5, accuracy: 0.65, cost_per_1k: 0.85, large_share: 0.6 },
          ],
        },
      },
    },
    http_batching: {
      simulated: false,
      measured_on: "loopback",
      n: 400,
      file: "eval/http_batching_results.json",
      updated_at: "2026-12-08T00:00:00Z",
      error: null,
      data: {
        modes: {
          sync: {
            "1": {
              requests: 200,
              concurrency: 1,
              ok: 200,
              errors: 0,
              elapsed_s: 1,
              throughput_rps: 200,
              p50_ms: 4,
              p95_ms: 9,
            },
            "64": {
              requests: 400,
              concurrency: 64,
              ok: 400,
              errors: 0,
              elapsed_s: 1,
              throughput_rps: 400,
              p50_ms: 80,
              p95_ms: 140,
            },
          },
          pool: {
            "1": {
              requests: 200,
              concurrency: 1,
              ok: 200,
              errors: 0,
              elapsed_s: 1,
              throughput_rps: 210,
              p50_ms: 3.8,
              p95_ms: 8,
            },
            "64": {
              requests: 400,
              concurrency: 64,
              ok: 400,
              errors: 0,
              elapsed_s: 0.5,
              throughput_rps: 780,
              p50_ms: 32,
              p95_ms: 68,
            },
          },
        },
      },
    },
    load_c1: {
      simulated: false,
      measured_on: "loopback",
      n: 500,
      file: "eval/load_c1.json",
      error: null,
      data: {
        results: {
          requests: 500,
          concurrency: 1,
          ok: 500,
          errors: 0,
          elapsed_s: 0.6,
          throughput_rps: 800,
          p50_ms: 1.1,
          p95_ms: 1.8,
        },
      },
    },
    load_c8: {
      simulated: false,
      measured_on: "loopback",
      n: 1000,
      file: "eval/load_c8.json",
      error: null,
      data: {
        results: {
          requests: 1000,
          concurrency: 8,
          ok: 1000,
          errors: 0,
          elapsed_s: 0.8,
          throughput_rps: 1200,
          p50_ms: 4,
          p95_ms: 8,
        },
      },
    },
    load_c64: {
      simulated: false,
      measured_on: "loopback",
      n: 2000,
      file: "eval/load_c64.json",
      error: null,
      data: {
        results: {
          requests: 2000,
          concurrency: 64,
          ok: 2000,
          errors: 0,
          elapsed_s: 6,
          throughput_rps: 330,
          p50_ms: 180,
          p95_ms: 750,
        },
      },
    },
    router_training: {
      simulated: true,
      measured_on: "synthetic",
      n: 37,
      file: "models/training.json",
      error: null,
      data: {
        chosen: "v3: v2 + length augmentation",
        versions: {
          "v3: v2 + length augmentation": {
            val_accuracy: 0.92,
            test_accuracy: 0.89,
            history: [
              { epoch: 0, loss: 0.69, train_acc: 0.52, val_acc: 0.5 },
              { epoch: 100, loss: 0.35, train_acc: 0.91, val_acc: 0.92 },
            ],
          },
        },
      },
    },
  },
};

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
    const makeRow = (ov: Partial<GatewayRecord>): GatewayRecord => ({
      question: "q",
      qid: null,
      difficulty: null,
      ts: 1000,
      response_id: "r",
      cache_entry_id: null,
      tenant_id: "default",
      model: "small",
      provider_model: null,
      finish_reason: "stop",
      answer: "a",
      correct: null,
      cost_usd: 0,
      baseline_cost_usd: 0.02,
      baseline_cost_estimated: true,
      tokens_estimated: false,
      latency_ms: 10,
      input_tokens: 10,
      output_tokens: 10,
      cache_hit: false,
      wrong_cache_hit: false,
      attempts: [],
      ...ov,
    });
    const out = selectLiveTabData(
      {
        n: 3,
        cost: 0.01,
        baseline: 0.05,
        baseline_cost_estimated: true,
        savings: 0.8,
        hit_rate: 0.33,
        hit_series: [0.2, 0.33],
        p50: 4,
        p95: 42,
        accuracy: null,
        accuracy_estimate: {
          estimate: null,
          ci95: null,
          sample_size: 4,
          estimated: true,
          daily_spend_usd: 0.001,
          label: "estimate",
        },
        split: { cache: 1, small: 1, large: 1 },
        wrong_cache_hits: 0,
        blocked: 1,
        cache_errors: 0,
        cum_cost: [0.005, 0.008, 0.01],
        cum_base: [0.015, 0.03, 0.05],
        latencies: [3, 18, 42],
        guard: true,
      },
      [
        makeRow({
          question: "q1",
          model: "cache",
          p_hard: 0.1,
          latency_ms: 3,
          cache_hit: true,
          cache_similarity: 0.92,
          response_id: "r1",
        }),
        makeRow({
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
        makeRow({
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
      {
        mode: "live",
        policy: "router",
        router_experimental: true,
        guard: true,
        cache_threshold: 0.8,
        router_threshold: 0.5,
        embedder_name: "minilm",
        embedder_version: "1",
        tiers: [],
      },
    );
    expect(out.meta.badge).toBe("Measured (live)");
    expect(out.similarityThresholdLabel).toBe("0.8–.9");
    expect(out.routerThresholdLabel).toBe("0.4–.6");
    expect(out.latencyEcdfSeries).toHaveLength(2);
    expect(out.cumCostSeries[1].points[2].ciHigh).toBeCloseTo(0.05);
    expect(out.shadow.collecting).toBe(true);
  });

  it("selectCacheTabData, selectRouterTabData, and selectSystemTabData compute honest takeaways, filters, and deltas", () => {
    const cache = selectCacheTabData(FIXTURE_BENCHMARKS, {
      embedder: "all-MiniLM-L6-v2",
      guard: "all",
    });
    expect(cache.guardWaterfall.map((w) => w.delta)).toEqual([15, -12, -2, 1]);
    expect(cache.fastestConfig?.embedder).toBe("tfidf");
    expect(cache.bestAtTarget?.embedder).toBe("all-MiniLM-L6-v2");

    const router = selectRouterTabData(FIXTURE_BENCHMARKS, { router: "all", source: "all" });
    expect(router.meta.badge).toBe("Experimental");
    expect(router.paretoPoints.some((p) => p.hollow)).toBe(true);
    expect(router.forestItems[0].statusText).toBe("not distinguishable from random");
    expect(router.overfitNotes[0]).toMatch(/isotonic overfit gap/);

    const sys = selectSystemTabData(FIXTURE_BENCHMARKS, "http");
    expect(sys.measuredMeta.badge).toBe("Measured (live)");
    expect(sys.simMeta.badge).toBe("Simulated");
    expect(sys.warmupMarkers).toHaveLength(3);
    expect(sys.httpBatchingGroups[1].items[1].statusText).toBe("1.95x vs sync");
  });
});
