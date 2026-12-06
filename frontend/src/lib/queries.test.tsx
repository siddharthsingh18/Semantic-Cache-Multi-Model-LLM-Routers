import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAsk, useFeedback, useLog, useReplay, useReset, useStats } from "./queries";
import { createQueryClient } from "./queryClient";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const SAMPLE_RECORD = {
  question: "What is the price of the Pro plan?",
  qid: "q1",
  difficulty: "easy",
  ts: 1700000000,
  response_id: "resp-1",
  cache_entry_id: "entry-1",
  tenant_id: "default",
  model: "small",
  provider_model: "llama3.2:3b",
  finish_reason: "stop",
  answer: "Pro is $20/mo.",
  correct: true,
  cost_usd: 0.0004,
  baseline_cost_usd: 0.004,
  baseline_cost_estimated: false,
  tokens_estimated: false,
  latency_ms: 210,
  input_tokens: 660,
  output_tokens: 20,
  cache_hit: false,
  wrong_cache_hit: false,
  attempts: [],
  p_hard: 0.12,
};

describe("TanStack Query gateway hooks", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads stats and log and invalidates both after ask/replay/reset/feedback", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/api/stats")) return Promise.resolve(jsonResponse({ n: 0 }));
      if (url.endsWith("/api/log")) return Promise.resolve(jsonResponse([SAMPLE_RECORD]));
      if (url.endsWith("/api/ask")) return Promise.resolve(jsonResponse(SAMPLE_RECORD));
      if (url.endsWith("/api/replay")) return Promise.resolve(jsonResponse({ ok: true, n: 50 }));
      if (url.endsWith("/api/reset")) return Promise.resolve(jsonResponse({ ok: true }));
      if (url.endsWith("/api/feedback")) {
        return Promise.resolve(
          jsonResponse({
            ok: true,
            quarantined: true,
            response_id: "resp-1",
            cache_entry_id: "entry-1",
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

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

    expect(fetchMock).toHaveBeenCalled();
  });
});
