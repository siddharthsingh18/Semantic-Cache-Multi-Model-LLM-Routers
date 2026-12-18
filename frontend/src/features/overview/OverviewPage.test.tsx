import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../lib/queryClient";
import { OverviewPage } from "./OverviewPage";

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

function renderOverview() {
  const qc = createQueryClient();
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
  });

  it("shows skeleton while pending and empty state with Replay 300 when n=0", async () => {
    mockReducedMotion(true);
    const user = userEvent.setup();
    let deferredStats = true;
    let resolveStats!: (r: Response) => void;
    const fetchMock = vi.fn((url: string) => {
      if (url === "/api/stats" && deferredStats) {
        deferredStats = false;
        return new Promise<Response>((resolve) => {
          resolveStats = resolve;
        });
      }
      if (url === "/api/replay") {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, n: 300 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ n: 0 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderOverview();
    expect(screen.getByTestId("overview-skeleton")).toBeInTheDocument();

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/stats", expect.any(Object));
    });

    resolveStats(
      new Response(JSON.stringify({ n: 0 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const replayBtn = await screen.findByRole("button", { name: "Replay 300" });
    await user.click(replayBtn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/replay",
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  it("renders savings, KPI tiles, and accuracy 'not measured' in live mode, and triggers action chips", async () => {
    mockReducedMotion(true);
    const user = userEvent.setup();
    let resetBody: string | null = null;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url === "/api/stats") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              n: 300,
              cost: 0.53,
              baseline: 5.23,
              baseline_cost_estimated: true,
              savings: 0.8986,
              hit_rate: 0.87,
              p50: 4,
              p95: 280,
              accuracy: null,
              split: { cache: 261, small: 24, large: 15 },
              wrong_cache_hits: null,
              blocked: 14,
              cache_errors: 0,
              cum_cost: [0.1, 0.53],
              cum_base: [1.0, 5.23],
              latencies: [4, 280],
              guard: true,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url === "/api/log") {
        return Promise.resolve(
          new Response("[]", {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url === "/api/reset") {
        resetBody = typeof init?.body === "string" ? init.body : null;
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, n: 300 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderOverview();

    expect(await screen.findByTestId("hero-saved")).toHaveTextContent("$4.70");
    expect(screen.getByTestId("overview-subhead")).toHaveTextContent("Saving 89.9% ($4.70)");
    expect(screen.getByTestId("kpi-requests")).toHaveTextContent("300");
    expect(screen.getByTestId("kpi-hit-rate")).toHaveTextContent("87.0%");
    expect(screen.getByTestId("kpi-blocked")).toHaveTextContent("14");
    expect(screen.getByTestId("kpi-latency")).toHaveTextContent("4 / 280 ms");
    expect(screen.getByTestId("kpi-accuracy")).toHaveTextContent("not measured");
    expect(
      screen.getByRole("button", { name: "How Cache hit rate is calculated" }),
    ).toBeInTheDocument();
    expect(await screen.findByTestId("cost-chart-summary")).toHaveTextContent(
      "Gateway $0.53 vs Baseline $5.23 (est.)",
    );
    expect(await screen.findByTestId("tier-donut-summary")).toHaveTextContent(
      "300 total · 87.0% cache",
    );
    expect(await screen.findByTestId("latency-histogram-summary")).toHaveTextContent(
      "p50 4 ms · p95 280 ms (2 samples)",
    );

    expect(await screen.findByTestId("gateway-orb")).toBeInTheDocument();
    expect(screen.queryByTestId("gateway-prism")).not.toBeInTheDocument();
    expect(screen.queryByTestId("request-flow-diagram")).not.toBeInTheDocument();
    expect(screen.queryByTestId("overview-insights")).not.toBeInTheDocument();
    expect(screen.queryByTestId("cache-heat-strip")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Guard on" }));
    await waitFor(() => {
      expect(resetBody).toBe(JSON.stringify({ guard: false }));
    });

    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(await screen.findByText("Gateway reset")).toBeInTheDocument();
  });
});
