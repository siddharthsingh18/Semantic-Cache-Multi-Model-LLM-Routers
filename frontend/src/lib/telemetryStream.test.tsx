import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../app/AppShell";
import { getConnectionSnapshot, resetConnectionState } from "./connectionStore";
import { queryKeys, useStats } from "./queries";
import { createQueryClient } from "./queryClient";
import { SseParser, runTelemetryStreamLoop } from "./telemetryStream";

const POPULATED_STATS = {
  n: 20,
  cost: 0.12,
  baseline: 1.5,
  baseline_cost_estimated: true,
  savings: 0.92,
  hit_rate: 0.85,
  p50: 5,
  p95: 140,
  accuracy: null,
  split: { cache: 17, small: 2, large: 1 },
  wrong_cache_hits: null,
  blocked: 2,
  cache_errors: 0,
  cum_cost: [0.05, 0.12],
  cum_base: [0.7, 1.5],
  latencies: [5, 140],
  guard: true,
};

function makeSseStream(onReady?: (ctrl: ReadableStreamDefaultController<Uint8Array>) => void) {
  const enc = new TextEncoder();
  let ctrlRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      ctrlRef = controller;
      onReady?.(controller);
    },
  });
  return {
    stream,
    push: (text: string) => ctrlRef?.enqueue(enc.encode(text)),
    close: () => ctrlRef?.close(),
  };
}

function StatsProbe() {
  const { data } = useStats();
  return <div data-testid="probe-n">{data ? String(data.n) : "none"}</div>;
}

describe("Telemetry SSE stream & stale badge (Step 5)", () => {
  afterEach(() => {
    cleanup();
    resetConnectionState();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("parses partial SSE chunks, heartbeat comments, and JSON events", () => {
    const parser = new SseParser();
    expect(parser.push("id: 7\nevent: stats\n")).toEqual([]);
    const events = parser.push('data: {"stats":{"n":0}}\r\n\r\n: heartbeat\n\n');
    expect(events).toEqual([
      { type: "event", id: "7", event: "stats", data: { stats: { n: 0 } } },
      { type: "heartbeat" },
    ]);
  });

  it("applies live SSE snapshot/stats/heartbeat to cache and recovers stale badge on heartbeat", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const sse = makeSseStream();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url === "/api/stream") {
          return Promise.resolve(
            new Response(sse.stream, {
              status: 200,
              headers: { "Content-Type": "text/event-stream" },
            }),
          );
        }
        if (url === "/api/stats") {
          return Promise.resolve(
            new Response(JSON.stringify({ n: 0 }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ status: "ok" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }),
    );

    const qc = createQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <AppShell />
          <StatsProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
      sse.push(
        `id: 1\nevent: snapshot\ndata: ${JSON.stringify({ stats: POPULATED_STATS, ts: 1 })}\n\n`,
      );
      await vi.advanceTimersByTimeAsync(10);
    });

    expect(screen.getByTestId("health-pill")).toHaveAttribute("data-transport", "sse");
    expect(screen.getByTestId("health-pill")).toHaveTextContent("live");
    expect(screen.getByTestId("probe-n")).toHaveTextContent("20");
    expect(screen.queryByTestId("stale-badge")).not.toBeInTheDocument();

    // Advance 11 seconds without new SSE frames or polling -> marks stale (>10 s)
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify({ error: "idle" }), { status: 503 })),
      ),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });
    expect(screen.getByTestId("stale-badge")).toHaveTextContent(/Stale · 1\ds/);

    // Receiving a fresh : heartbeat comment over the existing SSE stream clears the stale badge
    await act(async () => {
      sse.push(": heartbeat\n\n");
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(screen.queryByTestId("stale-badge")).not.toBeInTheDocument();
  });

  it("reconnects with Last-Event-ID after stream drop and honors 503 Retry-After", async () => {
    vi.useFakeTimers();
    const seenHeaders: Array<string | null> = [];
    let callIdx = 0;
    const sse1 = makeSseStream();
    const sse2 = makeSseStream();

    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      const hdrs = new Headers(init?.headers);
      seenHeaders.push(hdrs.get("Last-Event-ID"));
      callIdx += 1;
      if (callIdx === 1) {
        return Promise.resolve(
          new Response(sse1.stream, {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          }),
        );
      }
      if (callIdx === 2) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: "capacity" }), {
            status: 503,
            headers: { "Retry-After": "1" },
          }),
        );
      }
      return Promise.resolve(
        new Response(sse2.stream, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }),
      );
    });

    const qc = createQueryClient();
    const controller = new AbortController();
    const loopPromise = runTelemetryStreamLoop({
      queryClient: qc,
      signal: controller.signal,
      fetchImpl: fetchMock as unknown as typeof fetch,
      minBackoffMs: 100,
      maxBackoffMs: 1_000,
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
      sse1.push(`id: 42\nevent: stats\ndata: ${JSON.stringify({ stats: { n: 0 } })}\n\n`);
      await vi.advanceTimersByTimeAsync(10);
      expect(getConnectionSnapshot().sseConnected).toBe(true);
      sse1.close();
      await vi.advanceTimersByTimeAsync(150);
    });

    // After first drop + minBackoffMs=100, call 2 got 503 with Retry-After=1s -> wait 1s for call 3
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_050);
    });

    expect(callIdx).toBe(3);
    expect(seenHeaders).toEqual([null, "42", "42"]);
    expect(getConnectionSnapshot().sseConnected).toBe(true);

    controller.abort();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
      await loopPromise;
    });
    expect(qc.getQueryData(queryKeys.stats)).toEqual({ n: 0 });
  });
});
