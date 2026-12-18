import { requestJson, trackPolling } from "./api";
import { getAuthCredentials } from "./authStore";
import {
  adminPurgeResponseSchema,
  examplesResponseSchema,
  feedbackResponseSchema,
  gatewayRecordSchema,
  logResponseSchema,
} from "./routeSchemas";
import type {
  AdminPurgeRequest,
  AdminPurgeResponse,
  AskRequest,
  FeedbackRequest,
  FeedbackResponse,
  GatewayRecord,
} from "./types";

export function fetchLog(signal?: AbortSignal): Promise<GatewayRecord[]> {
  return trackPolling(requestJson("/api/log", logResponseSchema, { signal }));
}

export function fetchExamples(signal?: AbortSignal): Promise<string[]> {
  return requestJson("/api/examples", examplesResponseSchema, { signal });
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
