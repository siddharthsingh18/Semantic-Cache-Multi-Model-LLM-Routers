import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useReplay, useReset, useStats } from "./queries";
import { useAsk, useFeedback, useLog } from "./routeQueries";
import { createQueryClient } from "./queryClient";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const SAMPLE_RECORD = {
  question: "Pro price?",
  qid: "q1",
  difficulty: "easy",
  ts: 1700000001,
  response_id: "resp-1",
  cache_entry_id: "entry-1",
  tenant_id: "default",
  model: "cache",
  provider_model: null,
  finish_reason: "stop",
  answer: "$20/mo.",
  correct: true,
  cost_usd: 0,
  baseline_cost_usd: 0.004,
  baseline_cost_estimated: false,
  tokens_estimated: false,
  latency_ms: 4,
  input_tokens: 0,
  output_tokens: 18,
  cache_hit: true,
  wrong_cache_hit: false,
  attempts: [],
};

describe("TanStack Query hooks", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("supports useStats, useLog, useAsk, useReplay, useReset, and useFeedback", async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url === "/api/stats") return Promise.resolve(jsonResponse({ n: 0 }));
      if (url === "/api/log") return Promise.resolve(jsonResponse([SAMPLE_RECORD]));
      if (url === "/api/ask") return Promise.resolve(jsonResponse(SAMPLE_RECORD));
      if (url === "/api/replay") return Promise.resolve(jsonResponse({ ok: true, n: 50 }));
      if (url === "/api/reset") return Promise.resolve(jsonResponse({ ok: true }));
      if (url === "/api/feedback") {
        return Promise.resolve(
          jsonResponse({
            ok: true,
            quarantined: true,
            response_id: "resp-1",
            cache_entry_id: "entry-1",
          }),
        );
      }
      return Promise.resolve(jsonResponse({ status: "ok" }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const qc = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () => ({
        stats: useStats(),
        log: useLog(),
        ask: useAsk(),
        replay: useReplay(),
        reset: useReset(),
        feedback: useFeedback(),
      }),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.stats.isSuccess).toBe(true);
      expect(result.current.log.isSuccess).toBe(true);
    });

    expect(result.current.stats.data).toEqual({ n: 0 });
    expect(result.current.log.data).toHaveLength(1);

    await act(async () => {
      await result.current.ask.mutateAsync({ question: "Pro price?" });
      await result.current.replay.mutateAsync({ n: 50 });
      await result.current.reset.mutateAsync({ guard: true });
      const fb = await result.current.feedback.mutateAsync({
        response_id: "resp-1",
        thumbs_down: true,
      });
      expect(fb.quarantined).toBe(true);
    });
  });
});
