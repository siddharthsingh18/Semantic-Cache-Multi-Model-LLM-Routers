import type { ZodType } from "zod";
import { getAuthCredentials } from "./authStore";
import { markConnectionFailure, markConnectionSuccess } from "./connectionStore";
import {
  type AdminPurgeRequest,
  adminPurgeResponseSchema,
  type AdminPurgeResponse,
  type AskRequest,
  examplesResponseSchema,
  type FeedbackRequest,
  feedbackResponseSchema,
  type FeedbackResponse,
  gatewayConfigSchema,
  type GatewayConfigResponse,
  type GatewayRecord,
  gatewayRecordSchema,
  healthResponseSchema,
  type HealthResponse,
  logResponseSchema,
  type ReplayRequest,
  replayResponseSchema,
  type ReplayResponse,
  type ResetRequest,
  resetResponseSchema,
  type ResetResponse,
  statsResponseSchema,
  type StatsResponse,
} from "./types";

export type GatewayErrorCode =
  "auth" | "spend_cap" | "rate_limit" | "timeout" | "aborted" | "network" | "validation" | "http";

export class GatewayApiError extends Error {
  readonly status: number;
  readonly code: GatewayErrorCode;
  readonly retryAfterSec?: number;

  constructor(
    message: string,
    opts: { status: number; code: GatewayErrorCode; retryAfterSec?: number },
  ) {
    super(message);
    this.name = "GatewayApiError";
    this.status = opts.status;
    this.code = opts.code;
    this.retryAfterSec = opts.retryAfterSec;
  }
}

export function isAuthError(error: unknown): error is GatewayApiError {
  return (
    error instanceof GatewayApiError &&
    (error.code === "auth" || error.status === 401 || error.status === 403)
  );
}

export interface RequestOptions {
  method?: "GET" | "POST";
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  includeAdminToken?: boolean;
}

const DEFAULT_TIMEOUT_MS = 15_000;

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: unknown; detail?: unknown };
    if (typeof data.error === "string" && data.error.trim()) {
      return data.error.trim();
    }
    if (typeof data.detail === "string" && data.detail.trim()) {
      return data.detail.trim();
    }
  } catch {
    // Ignore non-JSON error bodies
  }
  return response.statusText || `HTTP ${String(response.status)}`;
}

async function requestJson<T>(
  url: string,
  schema: ZodType<T>,
  options: RequestOptions = {},
): Promise<T> {
  const {
    method = "GET",
    body,
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    includeAdminToken = false,
  } = options;

  const creds = getAuthCredentials();
  const headers = new Headers();
  if (body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  if (creds.apiKey.trim()) {
    headers.set("X-API-Key", creds.apiKey.trim());
  }
  if (includeAdminToken && creds.adminToken.trim()) {
    headers.set("X-Admin-Token", creds.adminToken.trim());
  }
  if (creds.tenantId.trim()) {
    headers.set("X-Tenant-ID", creds.tenantId.trim());
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort();
  };

  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timerId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new GatewayApiError(
        `Request timed out after ${String(Math.round(timeoutMs / 1000))} s. The gateway or upstream model did not reply in time. Retry or shorten the prompt.`,
        {
          status: 408,
          code: "timeout",
        },
      );
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new GatewayApiError("Request cancelled by user before completion.", {
        status: 0,
        code: "aborted",
      });
    }
    throw new GatewayApiError(
      "Cannot reach the gateway server. Ensure uvicorn is running and check your connection, then retry.",
      {
        status: 0,
        code: "network",
      },
    );
  } finally {
    window.clearTimeout(timerId);
    signal?.removeEventListener("abort", onExternalAbort);
  }

  if (!response.ok) {
    const message = await readErrorMessage(response);
    if (response.status === 401 || response.status === 403) {
      throw new GatewayApiError(message, { status: response.status, code: "auth" });
    }
    if (response.status === 402) {
      throw new GatewayApiError(message, { status: 402, code: "spend_cap" });
    }
    if (response.status === 429) {
      const retryRaw = response.headers.get("Retry-After");
      const retryAfterSec = retryRaw ? Number.parseInt(retryRaw, 10) : undefined;
      throw new GatewayApiError(message, {
        status: 429,
        code: "rate_limit",
        retryAfterSec: Number.isFinite(retryAfterSec) ? retryAfterSec : undefined,
      });
    }
    throw new GatewayApiError(message, { status: response.status, code: "http" });
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new GatewayApiError("Gateway returned malformed JSON", {
      status: response.status,
      code: "validation",
    });
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new GatewayApiError("Unexpected response format from gateway", {
      status: response.status,
      code: "validation",
    });
  }

  return parsed.data;
}

async function trackPolling<T>(promise: Promise<T>): Promise<T> {
  try {
    const result = await promise;
    markConnectionSuccess();
    return result;
  } catch (err) {
    if (err instanceof GatewayApiError) {
      if (
        err.code !== "aborted" &&
        err.code !== "auth" &&
        err.status !== 401 &&
        err.status !== 403
      ) {
        markConnectionFailure(err.message);
      }
    } else if (err instanceof Error) {
      markConnectionFailure(err.message);
    }
    throw err;
  }
}

export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return trackPolling(requestJson("/healthz", healthResponseSchema, { signal }));
}

export async function fetchStats(signal?: AbortSignal): Promise<StatsResponse> {
  return trackPolling(
    (async () => {
      if (typeof window !== "undefined") {
        const win = window as Window & { __ORIEL_BOOT_STATS__?: Promise<unknown> };
        const pending = win.__ORIEL_BOOT_STATS__;
        if (pending) {
          delete win.__ORIEL_BOOT_STATS__;
          try {
            const payload = await pending;
            if (payload !== null && !signal?.aborted) {
              const parsed = statsResponseSchema.safeParse(payload);
              if (parsed.success) {
                return parsed.data;
              }
            }
          } catch {
            // Fall through to standard requestJson
          }
        }
      }
      return requestJson("/api/stats", statsResponseSchema, { signal });
    })(),
  );
}

export function fetchLog(signal?: AbortSignal): Promise<GatewayRecord[]> {
  return trackPolling(requestJson("/api/log", logResponseSchema, { signal }));
}

export function fetchExamples(signal?: AbortSignal): Promise<string[]> {
  return requestJson("/api/examples", examplesResponseSchema, { signal });
}

export function fetchConfig(signal?: AbortSignal): Promise<GatewayConfigResponse> {
  return requestJson("/api/config", gatewayConfigSchema, { signal });
}

export function askGateway(req: AskRequest, signal?: AbortSignal): Promise<GatewayRecord> {
  return requestJson("/api/ask", gatewayRecordSchema, {
    method: "POST",
    body: req,
    signal,
    timeoutMs: 30_000,
  });
}

export function replayTraffic(req: ReplayRequest = { n: 300 }): Promise<ReplayResponse> {
  return requestJson("/api/replay", replayResponseSchema, {
    method: "POST",
    body: req,
    includeAdminToken: true,
    timeoutMs: 60_000,
  });
}

export function resetGateway(req: ResetRequest): Promise<ResetResponse> {
  return requestJson("/api/reset", resetResponseSchema, {
    method: "POST",
    body: req,
    includeAdminToken: true,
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
