import type { z } from "zod";
import { getAuthCredentials } from "./authStore";
import {
  type AdminPurgeRequest,
  type AdminPurgeResponse,
  adminPurgeResponseSchema,
  apiErrorPayloadSchema,
  type AskRequest,
  examplesResponseSchema,
  type FeedbackRequest,
  type FeedbackResponse,
  feedbackResponseSchema,
  type GatewayRecord,
  gatewayRecordSchema,
  type HealthResponse,
  healthResponseSchema,
  logResponseSchema,
  type ReplayRequest,
  type ReplayResponse,
  replayResponseSchema,
  type ResetRequest,
  type ResetResponse,
  resetResponseSchema,
  type StatsResponse,
  statsResponseSchema,
} from "./types";

export type ApiErrorKind =
  | "auth"
  | "rate_limit"
  | "spend_cap"
  | "validation"
  | "not_found"
  | "timeout"
  | "network"
  | "schema"
  | "server";

export interface ApiErrorOptions {
  kind: ApiErrorKind;
  status: number | null;
  retryAfterSec?: number | null;
  details?: string;
}

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | null;
  readonly retryAfterSec: number | null;
  readonly details: string | undefined;

  constructor(message: string, options: ApiErrorOptions) {
    super(message);
    this.name = "ApiError";
    this.kind = options.kind;
    this.status = options.status;
    this.retryAfterSec = options.retryAfterSec ?? null;
    this.details = options.details;
  }

  get isAuthError(): boolean {
    return this.kind === "auth" || this.status === 401 || this.status === 403;
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

function classifyHttpStatus(status: number): ApiErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 402) return "spend_cap";
  if (status === 429) return "rate_limit";
  if (status === 404) return "not_found";
  if (status >= 400 && status < 500) return "validation";
  return "server";
}

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

export interface RequestOptions {
  method?: "GET" | "POST";
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const REPLAY_TIMEOUT_MS = 60_000;

export async function requestJson<T>(
  path: string,
  schema: z.ZodType<T>,
  options: RequestOptions = {},
): Promise<T> {
  const { method = "GET", body, timeoutMs = DEFAULT_TIMEOUT_MS, signal } = options;

  const controller = new AbortController();
  const timeoutState = { expired: false };

  const onExternalAbort = () => {
    controller.abort(signal?.reason);
  };
  if (signal) {
    if (signal.aborted) {
      controller.abort(signal.reason);
    } else {
      signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer = window.setTimeout(() => {
    timeoutState.expired = true;
    controller.abort();
  }, timeoutMs);

  const creds = getAuthCredentials();
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (creds.apiKey) {
    headers["X-API-Key"] = creds.apiKey;
  } else if (creds.tenantId) {
    headers["X-Tenant-ID"] = creds.tenantId;
  }
  if (creds.adminToken) {
    headers["X-Admin-Token"] = creds.adminToken;
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", onExternalAbort);

    if (timeoutState.expired) {
      throw new ApiError(`Request to ${path} timed out after ${String(timeoutMs)} ms`, {
        kind: "timeout",
        status: null,
      });
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    const detail = err instanceof Error ? err.message : "Network request failed";
    throw new ApiError(`Network error reaching ${path}: ${detail}`, {
      kind: "network",
      status: null,
      details: detail,
    });
  }

  window.clearTimeout(timer);
  signal?.removeEventListener("abort", onExternalAbort);

  const rawText = await response.text();
  let parsedJson: unknown = null;
  if (rawText.length > 0) {
    try {
      parsedJson = JSON.parse(rawText) as unknown;
    } catch {
      throw new ApiError(
        `Expected JSON from ${path} (HTTP ${String(response.status)}), received invalid payload`,
        {
          kind: response.ok ? "schema" : classifyHttpStatus(response.status),
          status: response.status,
          details: rawText.slice(0, 200),
        },
      );
    }
  }

  if (!response.ok) {
    const errPayload = apiErrorPayloadSchema.safeParse(parsedJson);
    const serverMsg = errPayload.success
      ? errPayload.data.error
      : `Request failed with HTTP ${String(response.status)}`;
    const retryAfterRaw = response.headers.get("Retry-After");
    const retryAfterParsed = retryAfterRaw ? Number.parseInt(retryAfterRaw, 10) : NaN;

    throw new ApiError(serverMsg, {
      kind: classifyHttpStatus(response.status),
      status: response.status,
      retryAfterSec: Number.isFinite(retryAfterParsed) ? retryAfterParsed : null,
    });
  }

  const validated = schema.safeParse(parsedJson);
  if (!validated.success) {
    const issueSummary = formatZodIssues(validated.error);
    throw new ApiError(`Unexpected response shape from ${path}: ${issueSummary}`, {
      kind: "schema",
      status: response.status,
      details: issueSummary,
    });
  }

  return validated.data;
}

export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return requestJson("/healthz", healthResponseSchema, { signal });
}

export function fetchStats(signal?: AbortSignal): Promise<StatsResponse> {
  return requestJson("/api/stats", statsResponseSchema, { signal });
}

export function fetchLog(signal?: AbortSignal): Promise<GatewayRecord[]> {
  return requestJson("/api/log", logResponseSchema, { signal });
}

export function fetchExamples(signal?: AbortSignal): Promise<string[]> {
  return requestJson("/api/examples", examplesResponseSchema, { signal });
}

export function askGateway(req: AskRequest, signal?: AbortSignal): Promise<GatewayRecord> {
  return requestJson("/api/ask", gatewayRecordSchema, {
    method: "POST",
    body: req,
    signal,
  });
}

export function replayTraffic(
  req: ReplayRequest = {},
  signal?: AbortSignal,
): Promise<ReplayResponse> {
  return requestJson("/api/replay", replayResponseSchema, {
    method: "POST",
    body: req,
    timeoutMs: REPLAY_TIMEOUT_MS,
    signal,
  });
}

export function resetGateway(req: ResetRequest = {}, signal?: AbortSignal): Promise<ResetResponse> {
  return requestJson("/api/reset", resetResponseSchema, {
    method: "POST",
    body: req,
    signal,
  });
}

export function sendFeedback(
  req: FeedbackRequest,
  signal?: AbortSignal,
): Promise<FeedbackResponse> {
  return requestJson("/api/feedback", feedbackResponseSchema, {
    method: "POST",
    body: req,
    signal,
  });
}

export function purgeAdminCache(
  req: AdminPurgeRequest,
  signal?: AbortSignal,
): Promise<AdminPurgeResponse> {
  return requestJson("/api/admin/purge", adminPurgeResponseSchema, {
    method: "POST",
    body: req,
    signal,
  });
}
