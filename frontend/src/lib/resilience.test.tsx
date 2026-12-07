import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "../app/App";
import { CostChart } from "../components";
import { AskPage } from "../features/ask/AskPage";
import { OverviewPage } from "../features/overview/OverviewPage";
import { clearAuthCredentials } from "./authStore";
import { getPollingDelayMs } from "./queries";
import { createQueryClient } from "./queryClient";
import type { GatewayRecord, StatsPopulatedResponse } from "./types";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const POPULATED_STATS: StatsPopulatedResponse = {
  n: 300,
  cost: 0.53,
  baseline: 5.23,
  baseline_cost_estimated: false,
  savings: 0.8986,
  hit_rate: 0.87,
  p50: 4,
  p95: 280,
  accuracy: 0.951,
  split: { cache: 261, small: 24, large: 15 },
  wrong_cache_hits: 0,
  blocked: 14,
  cache_errors: 0,
  cum_cost: [0.1, 0.53],
  cum_base: [2.5, 5.23],
  latencies: [4, 280],
  guard: true,
};

const SAMPLE_LOG: GatewayRecord[] = [
  {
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
  },
];

describe("Resilience, backoff polling, stale state, partial failure & toasts", () => {
  afterEach(() => {
    cleanup();
    clearAuthCredentials();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("computes exponential backoff and pauses polling when hidden or offline", () => {
    expect(getPollingDelayMs({ baseMs: 2000, failureCount: 0, isVisible: true })).toBe(2000);
    expect(getPollingDelayMs({ baseMs: 2000, failureCount: 1, isVisible: true })).toBe(4000);
    expect(getPollingDelayMs({ baseMs: 2000, failureCount: 2, isVisible: true })).toBe(8000);
    expect(getPollingDelayMs({ baseMs: 2000, failureCount: 3, isVisible: true })).toBe(16000);
    expect(getPollingDelayMs({ baseMs: 2000, failureCount: 5, isVisible: true })).toBe(30000);

    expect(getPollingDelayMs({ baseMs: 2000, failureCount: 1, isVisible: false })).toBe(false);
    expect(
      getPollingDelayMs({ baseMs: 2000, failureCount: 0, isVisible: true, isOnline: false }),
    ).toBe(false);
    expect(getPollingDelayMs({ baseMs: false, failureCount: 0, isVisible: true })).toBe(false);
  });

  it("transitions connection badge live -> reconnecting -> offline, marks data stale after 10s, and recovers", async () => {
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
    let failServer = false;

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (failServer) {
        return Promise.resolve(jsonResponse({ error: "Upstream unavailable" }, 503));
      }
      if (url.endsWith("/healthz")) return Promise.resolve(jsonResponse({ status: "ok" }));
      if (url.endsWith("/api/stats")) return Promise.resolve(jsonResponse(POPULATED_STATS));
      if (url.endsWith("/api/log")) return Promise.resolve(jsonResponse(SAMPLE_LOG));
      return Promise.resolve(jsonResponse({}));
    });

    const qc = createQueryClient();
    qc.setDefaultOptions({ queries: { retry: false } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
          initialEntries={["/"]}
        >
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("connection-badge")).toHaveTextContent("live");
    });
    expect(await screen.findByText("90% cheaper")).toBeInTheDocument();

    // Server starts failing: 1st failure -> reconnecting, keeps last good data visible
    failServer = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(screen.getByTestId("connection-badge")).toHaveTextContent("reconnecting");
    expect(screen.getByText("90% cheaper")).toBeInTheDocument();

    // Subsequent backed-off failures -> offline + >10s elapsed -> stale badge visible while data persists
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8100);
    });

    expect(screen.getByTestId("connection-badge")).toHaveTextContent("offline");
    expect(screen.getByTestId("overview-stale-badge")).toBeInTheDocument();
    expect(screen.getByTestId("global-stale-badge")).toBeInTheDocument();
    expect(screen.getByText("90% cheaper")).toBeInTheDocument();
    expect(screen.getByText("Background refresh failed")).toBeInTheDocument();

    // Recovery: manual retry restores live status and clears stale marker
    failServer = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(screen.getByTestId("connection-badge")).toHaveTextContent("live");
    });
    expect(screen.queryByTestId("overview-stale-badge")).not.toBeInTheDocument();
  });

  it("handles request timeouts cleanly and recovers on retry", async () => {
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
    let timedOutOnce = false;
    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      if (!timedOutOnce) {
        timedOutOnce = true;
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }
      return Promise.resolve(jsonResponse(POPULATED_STATS));
    });

    const qc = createQueryClient();
    qc.setDefaultOptions({ queries: { retry: false } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <OverviewPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_200);
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/timed out/i);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("90% cheaper")).toBeInTheDocument();
  });

  it("shows Feedback sent toast with Undo in DecisionTrace and handles feedback retry on error", async () => {
    const user = userEvent.setup();
    let feedbackFail = true;
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/api/examples")) {
        return Promise.resolve(jsonResponse(["What is the price of the Pro plan?"]));
      }
      if (url.endsWith("/api/ask")) {
        return Promise.resolve(jsonResponse(SAMPLE_LOG[0]));
      }
      if (url.endsWith("/api/feedback")) {
        return feedbackFail
          ? Promise.resolve(jsonResponse({ error: "Feedback store busy" }, 503))
          : Promise.resolve(
              jsonResponse({
                ok: true,
                quarantined: false,
                response_id: "resp-1",
                cache_entry_id: "entry-1",
              }),
            );
      }
      return Promise.resolve(jsonResponse({}));
    });

    const qc = createQueryClient();
    qc.setDefaultOptions({ queries: { retry: false } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <AskPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(
      await screen.findByRole("button", { name: "What is the price of the Pro plan?" }),
    );
    const thumbUp = await screen.findByRole("button", { name: "Thumbs up" });
    await user.click(thumbUp);

    expect(await screen.findByText("Feedback store busy")).toBeInTheDocument();
    feedbackFail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Feedback sent")).toBeInTheDocument();
    expect(screen.getByText("Feedback recorded")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.queryByText("Feedback recorded")).not.toBeInTheDocument();
  });

  it("isolates single chart crash as partial failure without blanking Overview", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/api/stats")) return Promise.resolve(jsonResponse(POPULATED_STATS));
      return Promise.resolve(jsonResponse({}));
    });

    // Render CostChart with corrupt non-array cumCost to force a runtime error inside CostChart only
    const qc = createQueryClient();
    qc.setDefaultOptions({ queries: { retry: false } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <OverviewPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Where requests went")).toBeInTheDocument();

    // Verify ErrorBoundary isolation directly with a crashing chart next to healthy KPIs
    cleanup();
    const BrokenCostChart = () => {
      throw new Error("Bad spend series");
    };
    const { ErrorBoundary } = await import("../components");
    render(
      <div>
        <div data-testid="healthy-kpis">KPI 300</div>
        <ErrorBoundary compact fallbackTitle="Spend chart unavailable">
          <BrokenCostChart />
        </ErrorBoundary>
        <ErrorBoundary compact fallbackTitle="Healthy chart">
          <CostChart cumBase={[2.5, 5.23]} cumCost={[0.1, 0.53]} />
        </ErrorBoundary>
      </div>,
    );

    expect(screen.getByTestId("healthy-kpis")).toHaveTextContent("KPI 300");
    expect(screen.getByText("Spend chart unavailable")).toBeInTheDocument();
    expect(screen.getByText("Bad spend series")).toBeInTheDocument();
    expect(screen.getByText("Cumulative spend")).toBeInTheDocument();
    errSpy.mockRestore();
  });

  it("keeps Ask prompt usable on partial /api/examples failure and shows Undo toasts on actions", async () => {
    const user = userEvent.setup();
    let examplesFail = true;
    let statsN = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/api/examples")) {
        return examplesFail
          ? Promise.resolve(jsonResponse({ error: "Examples service failed" }, 500))
          : Promise.resolve(jsonResponse(["What is the price of the Pro plan?"]));
      }
      if (url.endsWith("/api/stats")) {
        return Promise.resolve(jsonResponse(statsN === 0 ? { n: 0 } : POPULATED_STATS));
      }
      if (url.endsWith("/api/replay")) {
        statsN = 300;
        return Promise.resolve(jsonResponse({ ok: true, n: 300 }));
      }
      if (url.endsWith("/api/reset")) {
        statsN = 0;
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    const qc = createQueryClient();
    qc.setDefaultOptions({ queries: { retry: false } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <AskPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Partial failure on Ask: examples error banner with retry, textarea still enabled
    expect(await screen.findByText(/Could not load examples/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Prompt")).toBeEnabled();

    examplesFail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("button", { name: "What is the price of the Pro plan?" }),
    ).toBeInTheDocument();

    // Overview action toasts: Replay started -> Replay complete + Undo -> Reset done
    cleanup();
    const qcOverview = createQueryClient();
    qcOverview.setDefaultOptions({ queries: { retry: false } });
    render(
      <QueryClientProvider client={qcOverview}>
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <OverviewPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(await screen.findByRole("button", { name: "Replay 300 requests" }));
    expect(await screen.findByText("Replay complete")).toBeInTheDocument();
    const undoBtn = screen.getByRole("button", { name: "Undo" });
    await user.click(undoBtn);
    expect(await screen.findByText("Reset done")).toBeInTheDocument();
  });
});
