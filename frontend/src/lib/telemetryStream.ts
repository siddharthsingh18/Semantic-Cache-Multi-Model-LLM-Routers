import { useEffect } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useAuthCredentials, getAuthCredentials } from "./authStore";
import {
  markConnectionFailure,
  markConnectionSuccess,
  setSseConnected,
  useConnectionStatus,
} from "./connectionStore";
import { queryKeys } from "./queries";
import { accuracyEstimateSchema, statsResponseSchema, type StatsResponse } from "./types";
import { useDocumentVisible } from "./useDocumentVisible";

export interface ParsedSseEvent {
  type: "event" | "heartbeat";
  id?: string;
  event?: string;
  data?: unknown;
}

export class SseParser {
  private buffer = "";

  push(chunk: string): ParsedSseEvent[] {
    this.buffer += chunk.replace(/\r\n/g, "\n");
    const out: ParsedSseEvent[] = [];

    for (;;) {
      const sepIdx = this.buffer.indexOf("\n\n");
      if (sepIdx === -1) break;
      const block = this.buffer.slice(0, sepIdx);
      this.buffer = this.buffer.slice(sepIdx + 2);

      let eventId: string | undefined;
      let eventType = "message";
      const dataLines: string[] = [];
      let sawHeartbeat = false;

      for (const line of block.split("\n")) {
        if (!line) continue;
        if (line.startsWith(":")) {
          if (line.toLowerCase().includes("heartbeat")) {
            sawHeartbeat = true;
          }
          continue;
        }
        if (line.startsWith("id:")) {
          eventId = line.slice(3).trim();
        } else if (line.startsWith("event:")) {
          eventType = line.slice(6).trim() || "message";
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trimStart());
        }
      }

      if (dataLines.length > 0) {
        const raw = dataLines.join("\n");
        let parsed: unknown = raw;
        try {
          parsed = JSON.parse(raw);
        } catch {
          // Keep raw string when payload is non-JSON text
        }
        out.push({ type: "event", id: eventId, event: eventType, data: parsed });
      } else if (sawHeartbeat) {
        out.push({ type: "heartbeat" });
      }
    }

    return out;
  }
}

export interface StreamLoopOptions {
  queryClient: QueryClient;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
  minBackoffMs?: number;
  maxBackoffMs?: number;
}

function buildStreamHeaders(lastEventId: string | null): Headers {
  const creds = getAuthCredentials();
  const headers = new Headers();
  headers.set("Accept", "text/event-stream");
  if (creds.apiKey.trim()) {
    headers.set("X-API-Key", creds.apiKey.trim());
  }
  if (creds.adminToken.trim()) {
    headers.set("X-Admin-Token", creds.adminToken.trim());
  }
  if (creds.tenantId.trim()) {
    headers.set("X-Tenant-ID", creds.tenantId.trim());
  }
  if (lastEventId) {
    headers.set("Last-Event-ID", lastEventId);
  }
  return headers;
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function applySseEventToCache(queryClient: QueryClient, item: ParsedSseEvent): void {
  if (item.type === "heartbeat") {
    markConnectionSuccess();
    return;
  }

  const payload =
    item.data && typeof item.data === "object" ? (item.data as Record<string, unknown>) : null;
  if (!payload) {
    markConnectionSuccess();
    return;
  }

  if (item.event === "snapshot" || item.event === "stats") {
    if (payload.stats !== undefined) {
      const parsed = statsResponseSchema.safeParse(payload.stats);
      if (parsed.success) {
        const isInitialEmptySnapshot =
          item.event === "snapshot" && !payload.backpressure_snapshot && parsed.data.n === 0;
        queryClient.setQueryData<StatsResponse | undefined>(queryKeys.stats, (prev) => {
          if (isInitialEmptySnapshot && prev && prev.n > 0) {
            return prev;
          }
          return parsed.data;
        });
      }
    }
    markConnectionSuccess();
    return;
  }

  if (item.event === "log") {
    markConnectionSuccess();
    void queryClient.invalidateQueries({ queryKey: queryKeys.log });
    return;
  }

  if (item.event === "review") {
    markConnectionSuccess();
    if (payload.accuracy_estimate !== undefined) {
      const accParsed = accuracyEstimateSchema.safeParse(payload.accuracy_estimate);
      if (accParsed.success) {
        queryClient.setQueryData(queryKeys.stats, (prev: unknown) => {
          if (prev && typeof prev === "object" && "n" in prev && (prev as { n: number }).n > 0) {
            return { ...prev, accuracy_estimate: accParsed.data };
          }
          return prev;
        });
      }
    }
    void queryClient.invalidateQueries({ queryKey: queryKeys.review });
  }
}

export async function runTelemetryStreamLoop({
  queryClient,
  signal,
  fetchImpl = fetch,
  minBackoffMs = 1_000,
  maxBackoffMs = 15_000,
}: StreamLoopOptions): Promise<void> {
  let lastEventId: string | null = null;
  let attempt = 0;
  let hadSseStream = false;

  while (!signal.aborted) {
    let customRetryMs: number | null = null;
    try {
      const response = await fetchImpl("/api/stream", {
        method: "GET",
        headers: buildStreamHeaders(lastEventId),
        signal,
      });

      if (response.status === 401 || response.status === 403 || response.status === 404) {
        setSseConnected(false);
        return;
      }

      if (response.status === 503) {
        setSseConnected(false);
        const retryAfter = Number.parseInt(response.headers.get("Retry-After") || "5", 10);
        customRetryMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 5_000;
        if (hadSseStream) {
          markConnectionFailure("SSE capacity reached; retrying");
        }
        throw new Error("SSE capacity reached");
      }

      const contentType = response.headers.get("content-type") || "";
      if (!response.ok || !contentType.includes("text/event-stream") || !response.body?.getReader) {
        // Server or test mock does not expose SSE -> fall back silently to 3 s polling
        setSseConnected(false);
        return;
      }

      hadSseStream = true;
      attempt = 0;
      setSseConnected(true);
      markConnectionSuccess();

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SseParser();
      const onAbort = () => {
        void reader.cancel().catch(() => {});
      };
      signal.addEventListener("abort", onAbort, { once: true });

      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done || signal.aborted) break;
          const text = decoder.decode(value, { stream: true });
          for (const item of parser.push(text)) {
            if (item.id) {
              lastEventId = item.id;
            }
            applySseEventToCache(queryClient, item);
          }
        }
      } finally {
        signal.removeEventListener("abort", onAbort);
      }

      setSseConnected(false);
      if (signal.aborted) return;
      markConnectionFailure("Telemetry stream disconnected; reconnecting");
    } catch {
      setSseConnected(false);
      if (signal.aborted) return;
      if (hadSseStream) {
        markConnectionFailure("Telemetry stream interrupted; retrying");
      }
    }

    const delayMs =
      customRetryMs ?? Math.min(maxBackoffMs, minBackoffMs * 2 ** Math.min(attempt, 4));
    attempt += 1;
    await sleepWithAbort(delayMs, signal);
  }
}

export function useTelemetryStream(): void {
  const qc = useQueryClient();
  const visible = useDocumentVisible();
  const conn = useConnectionStatus();
  const creds = useAuthCredentials();

  useEffect(() => {
    if (!visible || !conn.online || typeof fetch !== "function") {
      setSseConnected(false);
      return;
    }

    const canUseNativeEventSource =
      typeof EventSource !== "undefined" &&
      !creds.apiKey.trim() &&
      !creds.adminToken.trim() &&
      (!creds.tenantId.trim() || creds.tenantId.trim() === "default");

    if (canUseNativeEventSource) {
      let es: EventSource | null = null;
      let closed = false;
      let openTimer: number | null = null;

      const handleEvent =
        (evType: "snapshot" | "stats" | "log" | "review") => (ev: MessageEvent<string>) => {
          if (closed) return;
          let parsed: unknown = ev.data;
          try {
            parsed = JSON.parse(ev.data);
          } catch {
            // Ignore malformed event data
          }
          applySseEventToCache(qc, {
            type: "event",
            id: ev.lastEventId || undefined,
            event: evType,
            data: parsed,
          });
        };

      const startNative = () => {
        if (closed) return;
        es = new EventSource("/api/stream");
        es.onopen = () => {
          if (closed) return;
          setSseConnected(true);
          markConnectionSuccess();
        };
        es.addEventListener("snapshot", handleEvent("snapshot"));
        es.addEventListener("stats", handleEvent("stats"));
        es.addEventListener("log", handleEvent("log"));
        es.addEventListener("review", handleEvent("review"));
        es.onerror = () => {
          if (closed) return;
          setSseConnected(false);
        };
      };

      if (typeof document !== "undefined" && document.readyState === "complete") {
        openTimer = window.setTimeout(startNative, 80);
      } else {
        const onLoad = () => {
          openTimer = window.setTimeout(startNative, 80);
        };
        window.addEventListener("load", onLoad, { once: true });
        return () => {
          closed = true;
          window.removeEventListener("load", onLoad);
          if (openTimer !== null) window.clearTimeout(openTimer);
          es?.close();
          setSseConnected(false);
        };
      }

      return () => {
        closed = true;
        if (openTimer !== null) window.clearTimeout(openTimer);
        es?.close();
        setSseConnected(false);
      };
    }

    const controller = new AbortController();
    void runTelemetryStreamLoop({ queryClient: qc, signal: controller.signal });
    return () => {
      controller.abort();
      setSseConnected(false);
    };
  }, [qc, visible, conn.online, creds.apiKey, creds.adminToken, creds.tenantId]);
}
