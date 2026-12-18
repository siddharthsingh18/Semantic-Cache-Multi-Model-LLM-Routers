import { z } from "zod";

export const healthResponseSchema = z.object({
  status: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const statsEmptySchema = z.object({
  n: z.literal(0),
});

export const accuracyEstimateSchema = z.object({
  estimate: z.number().nullable(),
  sample_size: z.number(),
  ci95: z.tuple([z.number(), z.number()]).nullable(),
  estimated: z.boolean().optional(),
  daily_spend_usd: z.number().optional(),
  label: z.string().optional(),
});
export type AccuracyEstimate = z.infer<typeof accuracyEstimateSchema>;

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
  accuracy_estimate: accuracyEstimateSchema.nullable().optional(),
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

export type { AdminPurgeResponse, FeedbackResponse, GatewayRecord } from "./routeSchemas";

export const replayResponseSchema = z.object({
  ok: z.boolean(),
  n: z.number(),
});
export type ReplayResponse = z.infer<typeof replayResponseSchema>;

export const resetResponseSchema = z.object({
  ok: z.boolean(),
});
export type ResetResponse = z.infer<typeof resetResponseSchema>;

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
  policy: z.string().optional(),
  router_experimental: z.boolean().optional(),
  guard: z.boolean().nullable(),
  cache_threshold: z.number().nullable(),
  router_threshold: z.number(),
  embedder_name: z.string().optional(),
  embedder_version: z.string().optional(),
  tiers: z.array(gatewayTierConfigSchema),
});
export type GatewayConfigResponse = z.infer<typeof gatewayConfigSchema>;

export interface AdminPurgeRequest {
  entry_id?: string;
  namespace?: string;
}
