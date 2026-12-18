import { z } from "zod";

export const ciTupleSchema = z.tuple([z.number(), z.number()]);

export const machineSpecsSchema = z.object({
  os: z.string().optional(),
  cpu: z.string().optional(),
  cpu_cores: z.number().optional(),
  ram_gb: z.number().nullable().optional(),
  python: z.string().optional(),
});
export type MachineSpecs = z.infer<typeof machineSpecsSchema>;

/* --- Source 1: eval/results.json (Simulated) --- */
const simConfigEntrySchema = z.object({
  cost_per_1k: z.number(),
  accuracy: z.number(),
  p50_ms: z.number(),
  p95_ms: z.number(),
  cache_hit_rate: z.number(),
  wrong_cache_hits: z.number().optional(),
  share_large: z.number().optional(),
  accuracy_easy: z.number().optional(),
  accuracy_hard: z.number().optional(),
});

const rangeStatsSchema = z.object({
  mean: z.number(),
  min: z.number(),
  max: z.number(),
});

export const simulatedEvalDataSchema = z.object({
  n_requests: z.number().optional(),
  n_unique_phrasings: z.number().optional(),
  share_easy: z.number().optional(),
  warmup: z.array(z.object({ n: z.number(), hit_rate: z.number() })).optional(),
  configs: z.record(z.string(), simConfigEntrySchema).optional(),
  multi_seed: z.record(z.string(), z.record(z.string(), rangeStatsSchema)).optional(),
  router_sweep: z
    .array(z.object({ threshold: z.number(), cost_per_1k: z.number(), accuracy: z.number() }))
    .optional(),
  cache_sweep: z
    .object({
      thresholds: z.array(z.number()),
      no_guard: z
        .object({
          hit_rate: z.array(z.number()),
          wrong_hits: z.array(z.number()),
          accuracy: z.array(z.number()),
        })
        .optional(),
      guard: z
        .object({
          hit_rate: z.array(z.number()),
          wrong_hits: z.array(z.number()),
          accuracy: z.array(z.number()),
        })
        .optional(),
    })
    .optional(),
});

/* --- Source 2: eval/embedder_results.json (Public / Held-out Cache Pairs) --- */
const embedderStageMetricsSchema = z.object({
  threshold: z.number(),
  precision: z.number(),
  precision_ci95: ciTupleSchema.optional(),
  recall: z.number(),
  recall_ci95: ciTupleSchema.optional(),
  f1: z.number(),
  wrong_hits: z.number(),
  tp: z.number().optional(),
  fp: z.number().optional(),
  tn: z.number().optional(),
  fn: z.number().optional(),
  total: z.number().optional(),
  grey_zone_candidates: z.number().optional(),
  grey_zone_rate: z.number().optional(),
  latency: z
    .object({
      mean_ms: z.number(),
      p50_ms: z.number(),
      p95_ms: z.number(),
      n_queries: z.number().optional(),
    })
    .optional(),
  target_met: z.boolean().optional(),
});

export const embedderPairsDataSchema = z.object({
  dataset: z.string().optional(),
  n_total_pairs: z.number().optional(),
  n_tune: z.number().optional(),
  n_validation: z.number().optional(),
  n_test: z.number().optional(),
  embedders: z.record(
    z.string(),
    z.object({
      stage2_kind: z.string().optional(),
      stage2_model: z.string().nullable().optional(),
      selected: z
        .object({
          threshold: z.number(),
          target_met: z.boolean().optional(),
          min_precision_target: z.number().optional(),
          tune_metrics: embedderStageMetricsSchema.optional(),
          validation_metrics: embedderStageMetricsSchema.optional(),
        })
        .optional(),
      test_ablation: z.record(z.string(), embedderStageMetricsSchema).optional(),
      test_ablation_reselected: z.record(z.string(), embedderStageMetricsSchema).optional(),
    }),
  ),
});
