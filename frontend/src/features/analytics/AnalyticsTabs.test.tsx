import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../lib/queryClient";
import { AnalyticsPage } from "./AnalyticsPage";
import { makeLogRow, TEST_BENCHMARKS, TEST_CONFIG, TEST_STATS } from "./analyticsFixtures";
import { resetAnalyticsUiForTests } from "./analyticsStore";

function mockReducedMotion(reduced = true) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("prefers-reduced-motion") ? reduced : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderAnalytics(initialEntry = "/analytics") {
  const qc = createQueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={[initialEntry]}
      >
        <AnalyticsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function extractFetchUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function installFetchStub(opts: {
  stats?: unknown;
  logs?: unknown;
  config?: unknown;
  benchmarks?: unknown;
  failStats?: boolean;
}) {
  const fn = vi.fn((input: RequestInfo | URL) => {
    const url = extractFetchUrl(input);
    if (url.startsWith("/api/stats")) {
      if (opts.failStats) return Promise.resolve(jsonResponse({ detail: "Stats down" }, 500));
      return Promise.resolve(jsonResponse(opts.stats ?? TEST_STATS));
    }
    if (url.startsWith("/api/log")) {
      return Promise.resolve(
        jsonResponse(
          opts.logs ?? [
            makeLogRow({
              model: "cache",
              cache_hit: true,
              cache_similarity: 0.92,
              p_hard: 0.1,
              latency_ms: 2.5,
            }),
            makeLogRow({
              model: "small",
              cache_similarity: 0.84,
              cache_reason: "blocked by slot guard",
              p_hard: 0.35,
              latency_ms: 19,
            }),
          ],
        ),
      );
    }
    if (url.startsWith("/api/config")) {
      return Promise.resolve(jsonResponse(opts.config ?? TEST_CONFIG));
    }
    if (url.startsWith("/api/benchmarks")) {
      return Promise.resolve(jsonResponse(opts.benchmarks ?? TEST_BENCHMARKS));
    }
    return Promise.resolve(jsonResponse({ status: "ok" }));
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("AnalyticsPage & 4 tabs", () => {
  afterEach(() => {
    cleanup();
    resetAnalyticsUiForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders Tab 1 Live Telemetry, announces tab changes, and exercises Cache/Router/System tabs", async () => {
    mockReducedMotion(true);
    installFetchStub({});
    const user = userEvent.setup();
    renderAnalytics("/analytics?tab=live");

    expect(await screen.findByText("Live gateway savings")).toBeInTheDocument();
    expect(await screen.findByText("Shadow accuracy (estimate)")).toBeInTheDocument();
    expect(screen.getByText("Collecting samples")).toBeInTheDocument();

    // Switch to Tab 2 (Cache Benchmarks) and verify live announcement + Compare 2 + filter
    await user.click(screen.getByRole("tab", { name: "Cache Benchmarks" }));
    expect(await screen.findByText("Cache hit precision by guard stage")).toBeInTheDocument();
    expect(screen.getByTestId("analytics-tab-live-region")).toHaveTextContent(
      "Showing Cache Benchmarks tab",
    );

    await user.click(screen.getByRole("button", { name: "Compare 2" }));
    expect(
      await screen.findByLabelText("Cache configuration comparison configuration A"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "all-MiniLM-L6-v2" }));

    // Switch to Tab 3 (Router Benchmarks)
    await user.click(screen.getByRole("tab", { name: "Router Benchmarks" }));
    expect(
      await screen.findByText("Cost vs accuracy Pareto frontier (with random baselines)"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("not distinguishable from random").length).toBeGreaterThanOrEqual(1);

    // Switch to Tab 4 (System & Throughput) and check separated Simulated section
    await user.click(screen.getByRole("tab", { name: "System & Throughput" }));
    expect(await screen.findByText("Concurrency scaling — throughput (req/s)")).toBeInTheDocument();
    expect(await screen.findByText("Multi-worker ONNX vs single-worker HTTP")).toBeInTheDocument();
    expect(await screen.findByText("Exact scan vs HNSW ANN (1k to 1M)")).toBeInTheDocument();
    expect(await screen.findByText("ONNX FP32 vs INT8 latency & held-out F1")).toBeInTheDocument();
    expect(screen.getByText("Simulated Evaluation Suite")).toBeInTheDocument();
  });

  it("handles empty live telemetry, partial benchmark failure, and query error retry cleanly", async () => {
    mockReducedMotion(true);
    const user = userEvent.setup();
    const partialBench = {
      ...TEST_BENCHMARKS,
      sources: {
        ...TEST_BENCHMARKS.sources,
        public_router: {
          simulated: false,
          measured_on: "public QA",
          n: null,
          file: "eval/public_router_results.json",
          error: "Corrupt router benchmark JSON",
          data: null,
        },
      },
    };
    const fetchSpy = installFetchStub({
      stats: { n: 0 },
      logs: [],
      benchmarks: partialBench,
    });

    renderAnalytics("/analytics?tab=live");
    expect(await screen.findByText("waiting for traffic")).toBeInTheDocument();
    expect(
      await screen.findByText(
        "Send or replay requests to inspect cache similarity score distribution.",
      ),
    ).toBeInTheDocument();

    // Partial failure: Cache tab stays healthy even when public_router is null
    await user.click(screen.getByRole("tab", { name: "Cache Benchmarks" }));
    expect(await screen.findByText("Paraphrase recall by guard stage")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Router Benchmarks" }));
    const errMsgs = await screen.findAllByText("Corrupt router benchmark JSON");
    expect(errMsgs.length).toBeGreaterThanOrEqual(1);

    // Full stats failure shows retry button
    cleanup();
    const errSpy = vi.fn((input: RequestInfo | URL) => {
      const url = extractFetchUrl(input);
      if (url.startsWith("/api/stats"))
        return Promise.resolve(jsonResponse({ detail: "boom" }, 500));
      if (url.startsWith("/api/config")) return Promise.resolve(jsonResponse(TEST_CONFIG));
      return Promise.resolve(jsonResponse([]));
    });
    vi.stubGlobal("fetch", errSpy);
    renderAnalytics("/analytics?tab=live");
    const retryButtons = await screen.findAllByRole("button", { name: /retry|try again/i });
    expect(retryButtons.length).toBeGreaterThanOrEqual(1);
    const callsBefore = errSpy.mock.calls.length;
    await user.click(retryButtons[0]);
    await waitFor(() => expect(errSpy.mock.calls.length).toBeGreaterThan(callsBefore));
    expect(fetchSpy).toHaveBeenCalled();
  });
});
