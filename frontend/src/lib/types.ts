import { z } from "zod";

export const healthResponseSchema = z.object({
  status: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const statsEmptySchema = z.object({
  n: z.literal(0),
});

export const statsPopulatedSchema = z.object({
  n: z.number(),
  cost: z.number(),
  baseline: z.number(),
  baseline_cost_estimated: z.boolean(),
  savings: z.number(),
  hit_rate: z.number(),
  hit_series: z.array(z.number()).optional(),
  p50: z.number(),
  p95: z.number(),
  accuracy: z.number().nullable(),
  split: z.record(z.string(), z.number()),
  wrong_cache_hits: z.number().nullable(),
  blocked: z.number(),
  cache_errors: z.number(),
  cum_cost: z.array(z.number()),
  cum_base: z.array(z.number()),
  latencies: z.array(z.number()),
  guard: z.boolean().nullable(),
});

export type StatsEmptyResponse = z.infer<typeof statsEmptySchema>;
export type StatsPopulatedResponse = z.infer<typeof statsPopulatedSchema>;

export const statsResponseSchema = z.union([statsEmptySchema, statsPopulatedSchema]);
export type StatsResponse = z.infer<typeof statsResponseSchema>;

export function isPopulatedStats(
  stats: StatsResponse | undefined,
): stats is StatsPopulatedResponse {
  return Boolean(stats && stats.n > 0);
}

export const gatewayRecordSchema = z.object({
  question: z.string(),
  qid: z.string().nullable(),
  difficulty: z.string().nullable(),
  ts: z.number(),
  response_id: z.string(),
  cache_entry_id: z.string().nullable(),
  tenant_id: z.string(),
  model: z.string(),
  provider_model: z.string().nullable(),
  finish_reason: z.string(),
  p_hard: z.number().nullable().optional(),
  answer: z.string().nullable(),
  correct: z.boolean().nullable(),
  cost_usd: z.number(),
  baseline_cost_usd: z.number(),
  baseline_cost_estimated: z.boolean(),
  tokens_estimated: z.boolean(),
  latency_ms: z.number(),
  input_tokens: z.number(),
  output_tokens: z.number(),
  cache_hit: z.boolean(),
  cached_from: z.string().optional(),
  wrong_cache_hit: z.boolean().nullable(),
  attempts: z.array(z.record(z.string(), z.unknown())),
  cache_similarity: z.number().nullable().optional(),
  cache_reason: z.string().nullable().optional(),
  error: z.string().optional(),
});

export type GatewayRecord = z.infer<typeof gatewayRecordSchema>;

export const logResponseSchema = z.array(gatewayRecordSchema);
export const examplesResponseSchema = z.array(z.string());

export const feedbackResponseSchema = z.object({
  ok: z.boolean(),
  quarantined: z.boolean(),
  response_id: z.string(),
  cache_entry_id: z.string().nullable().optional(),
});
export type FeedbackResponse = z.infer<typeof feedbackResponseSchema>;

export const replayResponseSchema = z.object({
  ok: z.boolean(),
  n: z.number(),
});
export type ReplayResponse = z.infer<typeof replayResponseSchema>;

export const resetResponseSchema = z.object({
  ok: z.boolean(),
});
export type ResetResponse = z.infer<typeof resetResponseSchema>;

export const adminPurgeResponseSchema = z.object({
  ok: z.boolean(),
  deleted_entries: z.number(),
  entry_id: z.string().nullable(),
  namespace: z.string().nullable(),
});
export type AdminPurgeResponse = z.infer<typeof adminPurgeResponseSchema>;

export interface AskRequest {
  question: string;
}

export interface ReplayRequest {
  n?: number;
}

export interface ResetRequest {
  guard: boolean;
}

export interface FeedbackRequest {
  response_id: string;
  thumbs_down?: boolean;
  rating?: "up" | "down" | "thumbs_up" | "thumbs_down" | 1 | -1;
  cache_entry_id?: string | null;
}

export const gatewayTierConfigSchema = z.object({
  key: z.string(),
  label: z.string(),
  provider_model: z.string(),
  usd_per_m_input: z.number(),
  usd_per_m_output: z.number(),
});
export type GatewayTierConfig = z.infer<typeof gatewayTierConfigSchema>;

export const gatewayConfigSchema = z.object({
  mode: z.string(),
  guard: z.boolean().nullable(),
  cache_threshold: z.number().nullable(),
  router_threshold: z.number(),
  tiers: z.array(gatewayTierConfigSchema),
});
export type GatewayConfigResponse = z.infer<typeof gatewayConfigSchema>;

export interface AdminPurgeRequest {
  entry_id?: string;
  namespace?: string;
}
