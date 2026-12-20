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
  grey_zone_candidate_share: z.number().optional(),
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

/* --- Source 3: eval/public_router_results.json (Public QA, Experimental) --- */
const vsRandomDiffSchema = z.object({
  mean_diff: z.number(),
  ci_low: z.number(),
  ci_high: z.number(),
  beats_random_with_ci: z.boolean(),
});

const routerStrategySummarySchema = z.object({
  accuracy: z.number(),
  cost_per_1k: z.number(),
  large_share: z.number(),
  accuracy_ci95: ciTupleSchema.optional(),
  cost_per_1k_ci95: ciTupleSchema.optional(),
  threshold: z.number().optional(),
  brier_score: z.number().optional(),
  log_loss: z.number().optional(),
  vs_random_diff_ci95: vsRandomDiffSchema.optional(),
});

const calibrationCvEntrySchema = z.object({
  chosen: z.string(),
  cv_logloss: z.record(z.string(), z.number()).optional(),
  cv_brier: z.record(z.string(), z.number()).optional(),
  isotonic_in_fold_logloss: z.number().optional(),
  isotonic_out_fold_logloss: z.number().optional(),
  isotonic_overfit_gap: z.number().optional(),
  rejected_isotonic_overfit: z.boolean().optional(),
  test_brier_raw: z.number().optional(),
  test_brier_calibrated: z.number().optional(),
  test_logloss_raw: z.number().optional(),
  test_logloss_calibrated: z.number().optional(),
});

const cascadeArmSchema = z.object({
  accuracy: z.number(),
  cost_per_1k: z.number(),
  p50_ms: z.number().optional(),
  p95_ms: z.number().optional(),
  large_share: z.number(),
  verify_rate: z.number().optional(),
});

export const publicRouterDataSchema = z.object({
  licenses: z.record(z.string(), z.string()).optional(),
  models: z.object({ small: z.string(), large: z.string() }).optional(),
  lambda_cost: z.number().optional(),
  splits: z.object({ train: z.number(), val: z.number(), test: z.number() }).optional(),
  positive_rate_y_hard: z.record(z.string(), z.number()).optional(),
  calibration_cv: z.record(z.string(), calibrationCvEntrySchema).optional(),
  test_summary: z.record(z.string(), routerStrategySummarySchema).optional(),
  any_router_beats_random_with_ci: z.boolean().optional(),
  test_at_threshold_0_5: z
    .record(
      z.string(),
      z.object({ accuracy: z.number(), cost_per_1k: z.number(), large_share: z.number() }),
    )
    .optional(),
  per_source_test: z
    .record(z.string(), z.record(z.string(), routerStrategySummarySchema))
    .optional(),
  cascade_comparison: z
    .record(
      z.string(),
      z.object({
        single_shot: cascadeArmSchema,
        cascade: cascadeArmSchema,
        cascade_wins: z.boolean(),
        default_cascade_enabled: z.boolean().optional(),
      }),
    )
    .optional(),
  threshold_sweeps: z
    .record(
      z.string(),
      z.array(
        z.object({
          threshold: z.number(),
          accuracy: z.number(),
          cost_per_1k: z.number(),
          large_share: z.number(),
        }),
      ),
    )
    .optional(),
});

/* --- Sources 4–7: eval/http_batching_results.json & eval/load_c*.json --- */
const loadMetricSchema = z.object({
  endpoint: z.string().optional(),
  requests: z.number(),
  concurrency: z.number(),
  ok: z.number(),
  errors: z.number(),
  elapsed_s: z.number(),
  throughput_rps: z.number(),
  cache_hit_rate: z.number().optional(),
  p50_ms: z.number().nullable(),
  p95_ms: z.number().nullable(),
  p99_ms: z.number().nullable().optional(),
  mean_ms: z.number().nullable().optional(),
});

export const httpBatchingDataSchema = z.object({
  machine_specs: machineSpecsSchema.optional(),
  modes: z.record(z.string(), z.record(z.string(), loadMetricSchema)).optional(),
  asgi: z.record(z.string(), z.record(z.string(), loadMetricSchema)).optional(),
});

export const loadResultDataSchema = z.object({
  machine_specs: machineSpecsSchema.optional(),
  results: loadMetricSchema.optional(),
});

/* --- Source 8: models/training.json (Simulated synthetic training curves) --- */
export const routerTrainingDataSchema = z.object({
  chosen: z.string().optional(),
  selected_on: z.string().optional(),
  n_test: z.number().optional(),
  versions: z.record(
    z.string(),
    z.object({
      val_accuracy: z.number(),
      val_brier_raw: z.number().optional(),
      val_brier_cal: z.number().optional(),
      test_accuracy: z.number(),
      test_brier_cal: z.number().optional(),
      n_train: z.number().optional(),
      n_val: z.number().optional(),
      n_test: z.number().optional(),
      easy_sent_to_large: z.number().optional(),
      hard_sent_to_small: z.number().optional(),
      history: z
        .array(
          z.object({
            epoch: z.number(),
            loss: z.number(),
            train_acc: z.number(),
            val_acc: z.number(),
          }),
        )
        .optional(),
    }),
  ),
});

/* --- Sources 9–11: eval/scale_results.json, eval/cache_ann_results.json, eval/onnx_quant_results.json --- */
const scaleRunSchema = z.object({
  config: z.string(),
  workers: z.number(),
  embedder: z.string().optional(),
  cache_backend: z.string().optional(),
  embed_batch_max: z.number().optional(),
  error_rate: z.number().optional(),
  endpoint: z.string(),
  requests: z.number(),
  concurrency: z.number(),
  throughput_rps: z.number(),
  p50_ms: z.number().nullable(),
  p95_ms: z.number().nullable(),
  p99_ms: z.number().nullable().optional(),
  server_cpu_pct: z.number().optional(),
  server_cpu_seconds: z.number().optional(),
});

export const scaleBenchmarksDataSchema = z.object({
  machine_specs: machineSpecsSchema.optional(),
  asgi_gap_note: z.string().optional(),
  runs: z.array(scaleRunSchema).optional(),
});

const annSearchMetricsSchema = z.object({
  ef_search: z.number().optional(),
  mean_ms: z.number(),
  p50_ms: z.number(),
  p95_ms: z.number(),
  recall_at_5: z.number().optional(),
  recall_target_met: z.boolean().optional(),
  rejected: z.boolean().optional(),
});

export const cacheAnnDataSchema = z.object({
  machine: z.string().optional(),
  dim: z.number().optional(),
  n_queries: z.number().optional(),
  top_k: z.number().optional(),
  recall_min_target: z.number().optional(),
  results: z
    .array(
      z.object({
        n_entries: z.number(),
        exact_method: z.string().optional(),
        exact_search: annSearchMetricsSchema,
        hnsw_search: annSearchMetricsSchema,
        hnsw_ablation_ef8: annSearchMetricsSchema.optional(),
        hnsw_ablation_ef128: annSearchMetricsSchema.optional(),
        hnsw_ablation_ef256: annSearchMetricsSchema.optional(),
      }),
    )
    .optional(),
});

export const onnxQuantDataSchema = z.object({
  machine_specs: machineSpecsSchema.optional(),
  dataset: z.string().optional(),
  max_allowed_f1_drop: z.number().optional(),
  backends: z
    .record(
      z.string(),
      z.object({
        label: z.string(),
        model_size_mb: z.number().nullable().optional(),
        cosine_vs_pytorch_mean: z.number().optional(),
        latency: z.object({
          single_mean_ms: z.number(),
          single_p50_ms: z.number().optional(),
          single_p95_ms: z.number(),
          batch_mean_ms: z.number().optional(),
          batch_per_query_ms: z.number(),
        }),
        test_metrics: z.record(z.string(), embedderStageMetricsSchema),
      }),
    )
    .optional(),
  comparison: z
    .object({
      f1_fp32: z.number().optional(),
      f1_int8: z.number().optional(),
      f1_delta_int8_minus_fp32: z.number().optional(),
      within_1pt_f1_gate: z.boolean().optional(),
      single_speedup_vs_fp32: z.number().optional(),
      batch_speedup_vs_fp32: z.number().optional(),
      recommended_for_cpu: z.boolean().optional(),
    })
    .optional(),
});

function sourceEnvelopeSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    data: dataSchema.nullable(),
    simulated: z.boolean(),
    measured_on: z.string(),
    n: z.number().nullable(),
    file: z.string(),
    updated_at: z.string().nullable().optional(),
    error: z.string().nullable(),
  });
}

export const benchmarksResponseSchema = z.object({
  generated_at: z.string(),
  machine_specs: machineSpecsSchema.nullable().optional(),
  sources: z.object({
    simulated_eval: sourceEnvelopeSchema(simulatedEvalDataSchema),
    embedder_pairs: sourceEnvelopeSchema(embedderPairsDataSchema),
    public_router: sourceEnvelopeSchema(publicRouterDataSchema),
    http_batching: sourceEnvelopeSchema(httpBatchingDataSchema),
    load_c1: sourceEnvelopeSchema(loadResultDataSchema),
    load_c8: sourceEnvelopeSchema(loadResultDataSchema),
    load_c64: sourceEnvelopeSchema(loadResultDataSchema),
    router_training: sourceEnvelopeSchema(routerTrainingDataSchema),
    scale_benchmarks: sourceEnvelopeSchema(scaleBenchmarksDataSchema).optional(),
    cache_ann: sourceEnvelopeSchema(cacheAnnDataSchema).optional(),
    onnx_quant: sourceEnvelopeSchema(onnxQuantDataSchema).optional(),
  }),
});

export type BenchmarksResponse = z.infer<typeof benchmarksResponseSchema>;
export type SimulatedEvalData = z.infer<typeof simulatedEvalDataSchema>;
export type EmbedderPairsData = z.infer<typeof embedderPairsDataSchema>;
export type PublicRouterData = z.infer<typeof publicRouterDataSchema>;
export type HttpBatchingData = z.infer<typeof httpBatchingDataSchema>;
export type LoadResultData = z.infer<typeof loadResultDataSchema>;
export type RouterTrainingData = z.infer<typeof routerTrainingDataSchema>;
