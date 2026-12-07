import { z } from "zod";

export type GatewayMode = "simulated" | "live";

export interface HealthResponse {
  status: string;
  mode?: GatewayMode;
  guard?: boolean | null;
  similarity_threshold?: number | null;
}

export const healthResponseSchema: z.ZodType<HealthResponse> = z.object({
  status: z.string(),
  mode: z.enum(["simulated", "live"]).optional(),
  guard: z.boolean().nullable().optional(),
  similarity_threshold: z.number().nullable().optional(),
});

export interface AttemptRecord {
  tier: string;
  provider_model: string | null;
  status: string;
  error: string | null;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  latency_ms: number;
  finish_reason: string | null;
}

export const attemptRecordSchema: z.ZodType<AttemptRecord> = z.object({
  tier: z.string(),
  provider_model: z.string().nullable(),
  status: z.string(),
  error: z.string().nullable(),
  input_tokens: z.number(),
  output_tokens: z.number(),
  cost_usd: z.number(),
  latency_ms: z.number(),
  finish_reason: z.string().nullable(),
});

export interface GatewayRecord {
  question: string;
  qid: string | null;
  difficulty: string | null;
  ts: number;
  response_id: string;
  cache_entry_id: string | null;
  tenant_id: string;
  model: string;
  provider_model: string | null;
  finish_reason: string | null;
  answer: string | null;
  correct: boolean | null;
  cost_usd: number;
  baseline_cost_usd: number;
  baseline_cost_estimated: boolean;
  tokens_estimated: boolean;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  cache_hit: boolean;
  wrong_cache_hit: boolean | null;
  attempts: AttemptRecord[];
  cache_similarity?: number | null;
  cache_reason?: string | null;
  cached_from?: string;
  p_hard?: number | null;
  error?: string;
}

export const gatewayRecordSchema: z.ZodType<GatewayRecord> = z.object({
  question: z.string(),
  qid: z.string().nullable(),
  difficulty: z.string().nullable(),
  ts: z.number(),
  response_id: z.string(),
  cache_entry_id: z.string().nullable(),
  tenant_id: z.string(),
  model: z.string(),
  provider_model: z.string().nullable(),
  finish_reason: z.string().nullable(),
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
  wrong_cache_hit: z.boolean().nullable(),
  attempts: z.array(attemptRecordSchema),
  cache_similarity: z.number().nullable().optional(),
  cache_reason: z.string().nullable().optional(),
  cached_from: z.string().optional(),
  p_hard: z.number().nullable().optional(),
  error: z.string().optional(),
});

export const logResponseSchema: z.ZodType<GatewayRecord[]> = z.array(gatewayRecordSchema);

export interface StatsEmptyResponse {
  n: 0;
  mode?: GatewayMode;
  guard?: boolean | null;
  similarity_threshold?: number | null;
}

export interface StatsPopulatedResponse {
  n: number;
  cost: number;
  baseline: number;
  baseline_cost_estimated: boolean;
  savings: number;
  hit_rate: number;
  p50: number;
  p95: number;
  accuracy: number | null;
  split: Record<string, number>;
  wrong_cache_hits: number | null;
  blocked: number;
  cache_errors: number;
  cum_cost: number[];
  cum_base: number[];
  hit_series?: number[];
  latencies: number[];
  guard: boolean | null;
  mode?: GatewayMode;
  similarity_threshold?: number | null;
}

export type StatsResponse = StatsEmptyResponse | StatsPopulatedResponse;

export function isPopulatedStats(stats: StatsResponse): stats is StatsPopulatedResponse {
  return stats.n > 0;
}

const statsEmptySchema: z.ZodType<StatsEmptyResponse> = z.object({
  n: z.literal(0),
  mode: z.enum(["simulated", "live"]).optional(),
  guard: z.boolean().nullable().optional(),
  similarity_threshold: z.number().nullable().optional(),
});

const statsPopulatedSchema: z.ZodType<StatsPopulatedResponse> = z.object({
  n: z.number().int().positive(),
  cost: z.number(),
  baseline: z.number(),
  baseline_cost_estimated: z.boolean(),
  savings: z.number(),
  hit_rate: z.number(),
  p50: z.number(),
  p95: z.number(),
  accuracy: z.number().nullable(),
  split: z.record(z.string(), z.number()),
  wrong_cache_hits: z.number().nullable(),
  blocked: z.number(),
  cache_errors: z.number(),
  cum_cost: z.array(z.number()),
  cum_base: z.array(z.number()),
  hit_series: z.array(z.number()).optional(),
  latencies: z.array(z.number()),
  guard: z.boolean().nullable(),
  mode: z.enum(["simulated", "live"]).optional(),
  similarity_threshold: z.number().nullable().optional(),
});

export const statsResponseSchema: z.ZodType<StatsResponse> = z.union([
  statsEmptySchema,
  statsPopulatedSchema,
]);

export const examplesResponseSchema: z.ZodType<string[]> = z.array(z.string());

export interface AskRequest {
  question: string;
}

export interface ReplayRequest {
  n?: number;
}

export interface ReplayResponse {
  ok: boolean;
  n: number;
}

export const replayResponseSchema: z.ZodType<ReplayResponse> = z.object({
  ok: z.boolean(),
  n: z.number(),
});

export interface ResetRequest {
  guard?: boolean;
}

export interface ResetResponse {
  ok: boolean;
}

export const resetResponseSchema: z.ZodType<ResetResponse> = z.object({
  ok: z.boolean(),
});

export interface FeedbackRequest {
  response_id: string;
  thumbs_down?: boolean | null;
  rating?: "up" | "down" | "thumbs_up" | "thumbs_down" | 1 | -1 | null;
  cache_entry_id?: string | null;
}

export interface FeedbackResponse {
  ok: boolean;
  quarantined: boolean;
  response_id: string;
  cache_entry_id: string | null;
}

export const feedbackResponseSchema: z.ZodType<FeedbackResponse> = z.object({
  ok: z.boolean(),
  quarantined: z.boolean(),
  response_id: z.string(),
  cache_entry_id: z.string().nullable(),
});

export interface AdminPurgeRequest {
  entry_id?: string | null;
  namespace?: string | null;
}

export interface AdminPurgeResponse {
  ok: boolean;
  deleted_entries: number;
  entry_id: string | null;
  namespace: string | null;
}

export const adminPurgeResponseSchema: z.ZodType<AdminPurgeResponse> = z.object({
  ok: z.boolean(),
  deleted_entries: z.number(),
  entry_id: z.string().nullable(),
  namespace: z.string().nullable(),
});

export const apiErrorPayloadSchema = z.object({
  error: z.string(),
});
