import { benchmarksResponseSchema, type BenchmarksResponse } from "../features/analytics/schemas";
import { requestJson, trackPolling } from "./api";
import { getAuthCredentials } from "./authStore";
import {
  adminPurgeResponseSchema,
  examplesResponseSchema,
  feedbackResponseSchema,
  gatewayRecordSchema,
  logResponseSchema,
} from "./routeSchemas";
import {
  reviewDecisionResponseSchema,
  reviewListResponseSchema,
  type AdminPurgeRequest,
  type AdminPurgeResponse,
  type AskRequest,
  type FeedbackRequest,
  type FeedbackResponse,
  type GatewayRecord,
  type ReviewDecisionRequest,
  type ReviewDecisionResponse,
  type ReviewListResponse,
} from "./types";

export function fetchLog(signal?: AbortSignal, limit?: number): Promise<GatewayRecord[]> {
  const url =
    limit && limit > 0 ? `/api/log?limit=${String(Math.min(200, Math.round(limit)))}` : "/api/log";
  return trackPolling(requestJson(url, logResponseSchema, { signal }));
}

export function fetchExamples(signal?: AbortSignal): Promise<string[]> {
  return requestJson("/api/examples", examplesResponseSchema, { signal });
}

export function fetchBenchmarks(signal?: AbortSignal): Promise<BenchmarksResponse> {
  return requestJson("/api/benchmarks", benchmarksResponseSchema, {
    signal,
    timeoutMs: 20_000,
  });
}

export function askGateway(req: AskRequest, signal?: AbortSignal): Promise<GatewayRecord> {
  return requestJson("/api/ask", gatewayRecordSchema, {
    method: "POST",
    body: req,
    signal,
    timeoutMs: 30_000,
  });
}

export function sendFeedback(req: FeedbackRequest): Promise<FeedbackResponse> {
  return requestJson("/api/feedback", feedbackResponseSchema, {
    method: "POST",
    body: req,
    includeAdminToken: Boolean(getAuthCredentials().adminToken.trim()),
  });
}

export function purgeAdminCache(req: AdminPurgeRequest): Promise<AdminPurgeResponse> {
  return requestJson("/api/admin/purge", adminPurgeResponseSchema, {
    method: "POST",
    body: req,
    includeAdminToken: true,
  });
}

export function fetchReviewQueue(signal?: AbortSignal, limit = 50): Promise<ReviewListResponse> {
  return requestJson(`/api/review?limit=${String(limit)}`, reviewListResponseSchema, {
    signal,
    includeAdminToken: Boolean(getAuthCredentials().adminToken.trim()),
  });
}

export function submitReviewDecision(req: ReviewDecisionRequest): Promise<ReviewDecisionResponse> {
  return requestJson("/api/review", reviewDecisionResponseSchema, {
    method: "POST",
    body: req,
    includeAdminToken: Boolean(getAuthCredentials().adminToken.trim()),
  });
}
