import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../lib/queryClient";
import type { StatsPopulatedResponse } from "../../lib/types";
import { OverviewPage } from "./OverviewPage";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const MOCK_POPULATED_STATS: StatsPopulatedResponse = {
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

function renderOverview() {
  const qc = createQueryClient();
  qc.setDefaultOptions({ queries: { retry: false } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter
        future={{
          v7_startTransition: true,
          v7_relativeSplatPath: true,
        }}
      >
        <OverviewPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("OverviewPage", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("renders skeletons while loading", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));

    renderOverview();

    expect(
      screen.getByRole("heading", { name: /Spend less\. Answer faster\./i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("overview-skeleton")).toBeInTheDocument();
  });

  it("renders EmptyState with Replay 300 requests button when stats.n is 0", async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/api/stats")) return Promise.resolve(jsonResponse({ n: 0 }));
      if (url.endsWith("/api/replay")) return Promise.resolve(jsonResponse({ ok: true, n: 300 }));
      return Promise.resolve(jsonResponse({}));
    });

    renderOverview();

    expect(await screen.findByRole("heading", { name: "No traffic yet" })).toBeInTheDocument();
    const replayBtn = screen.getByRole("button", { name: "Replay 300" });
    await user.click(replayBtn);

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/replay",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ n: 300 }),
        }),
      );
    });
  });

  it("renders hero savings and KPI tiles with mocked data, plus 'not measured' in live mode", async () => {
    let statsPayload: StatsPopulatedResponse = MOCK_POPULATED_STATS;
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/api/stats")) return Promise.resolve(jsonResponse(statsPayload));
      return Promise.resolve(jsonResponse({}));
    });

    renderOverview();

    expect(await screen.findByText("90% cheaper")).toBeInTheDocument();
    const kpis = within(screen.getByLabelText("Gateway KPIs"));
    await waitFor(
      () => {
        expect(screen.getByTestId("hero-saved")).toHaveTextContent("$4.70");
        expect(kpis.getByText("300")).toBeInTheDocument();
        expect(
          kpis.getByText((_content, el) => el?.tagName === "SPAN" && el.textContent === "87%"),
        ).toBeInTheDocument();
        expect(kpis.getByText("14")).toBeInTheDocument();
        expect(
          kpis.getByText(
            (_content, el) => el?.tagName === "SPAN" && el.textContent === "4 / 280 ms",
          ),
        ).toBeInTheDocument();
        expect(
          kpis.getByText((_content, el) => el?.tagName === "SPAN" && el.textContent === "95.1%"),
        ).toBeInTheDocument();
      },
      { timeout: 2500 },
    );

    // Charts match Overview stats exactly
    expect(screen.getByTestId("cost-chart-readout")).toHaveTextContent("Gateway $0.53");
    expect(screen.getByTestId("cost-chart-readout")).toHaveTextContent("Always-large $5.23");
    expect(screen.getByTestId("donut-centre-value")).toHaveTextContent("300");
    expect(screen.getByRole("button", { name: /Served from cache/i })).toHaveTextContent(
      "261 (87%)",
    );
    expect(screen.getByTestId("latency-p50-marker")).toHaveTextContent("p50 4ms");
    expect(screen.getByTestId("latency-p95-marker")).toHaveTextContent("p95 280ms");
    expect(screen.getByTestId("gateway-orb")).toBeInTheDocument();

    // Switch to live mode (accuracy === null -> "not measured")
    statsPayload = { ...MOCK_POPULATED_STATS, accuracy: null, wrong_cache_hits: null };
    cleanup();
    renderOverview();

    expect(await screen.findByText("not measured")).toBeInTheDocument();
    expect(screen.getByText("live mode (no ground truth)")).toBeInTheDocument();
  });

  it("renders ErrorState with retry and recovers when retry succeeds", async () => {
    const user = userEvent.setup();
    let shouldFail = true;

    vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      if (shouldFail) {
        return Promise.resolve(jsonResponse({ error: "Gateway unavailable" }, 503));
      }
      return Promise.resolve(jsonResponse(MOCK_POPULATED_STATS));
    });

    renderOverview();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Gateway unavailable");

    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("90% cheaper")).toBeInTheDocument();
  });

  it("mode chips trigger Guard toggle and Reset, and poll every 2s only while tab is visible", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);

    let statsCalls = 0;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/api/stats")) {
        statsCalls += 1;
        return Promise.resolve(jsonResponse(MOCK_POPULATED_STATS));
      }
      if (url.endsWith("/api/reset")) {
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderOverview();

    await waitFor(() => {
      expect(screen.getByText("90% cheaper")).toBeInTheDocument();
    });
    const initialCalls = statsCalls;

    // 2s elapsed while visible -> polls once
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(statsCalls).toBeGreaterThan(initialCalls);

    // Hide tab -> polling stops while keeping previous data visible
    hidden = true;
    act(() => {
      fireEvent(document, new Event("visibilitychange"));
    });
    const callsWhenHidden = statsCalls;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4500);
    });
    expect(statsCalls).toBe(callsWhenHidden);
    expect(screen.getByText("90% cheaper")).toBeInTheDocument();

    // Show tab -> polling resumes
    hidden = false;
    act(() => {
      fireEvent(document, new Event("visibilitychange"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(statsCalls).toBeGreaterThan(callsWhenHidden);

    // Guard chip toggles guard off via /api/reset { guard: false }
    const guardBtn = screen.getByRole("button", { name: /Guard on/i });
    expect(guardBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(guardBtn);
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/reset",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ guard: false }),
        }),
      );
    });
  });
});
