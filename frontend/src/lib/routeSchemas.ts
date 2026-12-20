import { z } from "zod";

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

export const adminPurgeResponseSchema = z.object({
  ok: z.boolean(),
  deleted_entries: z.number(),
  entry_id: z.string().nullable(),
  namespace: z.string().nullable(),
});
export type AdminPurgeResponse = z.infer<typeof adminPurgeResponseSchema>;

export const reviewVerdictSchema = z.enum([
  "valid_hit",
  "wrong_hit",
  "small_ok",
  "needs_large",
  "dismiss",
]);
export type ReviewVerdict = z.infer<typeof reviewVerdictSchema>;

export const reviewQueueItemSchema = z.object({
  cache_entry_id: z.string(),
  response_id: z.string().nullable().optional(),
  tenant_id: z.string().optional(),
  quarantined_at: z.number().nullable().optional(),
  reason: z.string().optional(),
  question: z.string().nullable().optional(),
  cached_from: z.string().nullable().optional(),
  answer: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  cache_similarity: z.number().nullable().optional(),
  cache_reason: z.string().nullable().optional(),
  judge_verdict: z.string().nullable().optional(),
  shadow_served_ok: z.boolean().nullable().optional(),
  latest_verdict: reviewVerdictSchema.nullable().optional(),
  reviewed_at: z.number().nullable().optional(),
  review_notes: z.string().nullable().optional(),
});
export type ReviewQueueItem = z.infer<typeof reviewQueueItemSchema>;

export const reviewHistoryItemSchema = z.object({
  id: z.number().optional(),
  ts: z.number(),
  response_id: z.string().nullable().optional(),
  cache_entry_id: z.string().nullable().optional(),
  tenant_id: z.string().optional(),
  verdict: reviewVerdictSchema,
  served_ok: z.boolean().nullable().optional(),
  judge_verdict: z.string().nullable().optional(),
  shadow_served_ok: z.boolean().nullable().optional(),
  reviewer: z.string().optional(),
  notes: z.string().nullable().optional(),
  question: z.string().nullable().optional(),
  cached_from: z.string().nullable().optional(),
});
export type ReviewHistoryItem = z.infer<typeof reviewHistoryItemSchema>;

export interface ReviewDecisionRequest {
  response_id?: string | null;
  cache_entry_id?: string | null;
  verdict: ReviewVerdict;
  unquarantine?: boolean;
  purge?: boolean;
  notes?: string;
  reviewer?: string;
}
