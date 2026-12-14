import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../app/AppShell";
import { ErrorBoundary } from "../components";
import { AskPage } from "../features/ask/AskPage";
import { OverviewPage } from "../features/overview/OverviewPage";
import {
  computePollIntervalMs,
  isDataStale,
  markConnectionFailure,
  markConnectionSuccess,
  resetConnectionState,
  setBrowserOnline,
} from "./connectionStore";
import { createQueryClient } from "./queryClient";

const POPULATED_STATS = {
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
};

function mockMotion(reduced: boolean) {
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Live data & resilience (Step 11)", () => {
  afterEach(() => {
    cleanup();
    resetConnectionState();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("computes exponential polling backoff and pauses when hidden or offline", () => {
    expect(computePollIntervalMs(2_000, 0, true, true)).toBe(2_000);
    expect(computePollIntervalMs(2_000, 1, true, true)).toBe(4_000);
    expect(computePollIntervalMs(2_000, 2, true, true)).toBe(8_000);
    expect(computePollIntervalMs(2_000, 4, true, true)).toBe(30_000);
    expect(computePollIntervalMs(2_000, 0, false, true)).toBe(false);
    expect(computePollIntervalMs(2_000, 0, true, false)).toBe(false);

    expect(isDataStale(null, 20_000)).toBe(false);
    expect(isDataStale(10_000, 19_999)).toBe(false);
    expect(isDataStale(10_000, 20_000)).toBe(true);
  });

  it("transitions connection badge live -> reconnecting -> offline -> live and marks stale after 10 s", async () => {
    mockMotion(false);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
    let shouldFail = false;
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation(() =>
          shouldFail
            ? Promise.resolve(jsonResponse({ error: "Service unavailable" }, 503))
            : Promise.resolve(jsonResponse({ status: "ok" })),
        ),
    );

    const qc = createQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <AppShell />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("health-pill")).toHaveTextContent("reconnecting");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(screen.getByTestId("health-pill")).toHaveTextContent("live");
    expect(screen.queryByTestId("stale-badge")).not.toBeInTheDocument();

    act(() => {
      markConnectionFailure("timeout");
    });
    expect(screen.getByTestId("health-pill")).toHaveTextContent("reconnecting");

    act(() => {
      markConnectionFailure("502");
      markConnectionFailure("502");
    });
    expect(screen.getByTestId("health-pill")).toHaveTextContent("offline");

    // Advance 11 seconds without a fresh success -> stale badge appears once back online
    shouldFail = true;
    act(() => {
      setBrowserOnline(true);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });
    expect(screen.getByTestId("stale-badge")).toHaveTextContent(/Stale · 1\ds/);

    shouldFail = false;
    act(() => {
      markConnectionSuccess(Date.now());
    });
    await act(async () => {
      await qc.refetchQueries({ queryKey: ["health"] });
    });
    expect(screen.getByTestId("health-pill")).toHaveTextContent("live");
    expect(screen.queryByTestId("stale-badge")).not.toBeInTheDocument();
  });

  it("keeps last good Overview data visible across poll errors and recovers on Retry, with Undo toast", async () => {
    mockMotion(true);
    const user = userEvent.setup();
    let statsFail = true;
    const resetBodies: string[] = [];

    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url === "/api/stats") {
        if (statsFail) {
          return Promise.resolve(jsonResponse({ error: "Upstream timeout" }, 504));
        }
        return Promise.resolve(jsonResponse(POPULATED_STATS));
      }
      if (url === "/api/reset") {
        if (typeof init?.body === "string") resetBodies.push(init.body);
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      return Promise.resolve(jsonResponse({ status: "ok" }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const qc = createQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <OverviewPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Stats unavailable")).toBeInTheDocument();

    // First Retry recovers full Overview
    statsFail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("hero-saved")).toHaveTextContent("$4.70");

    // Subsequent poll failure must keep Hero, KPIs & charts visible on screen
    statsFail = true;
    await act(async () => {
      await qc.refetchQueries({ queryKey: ["stats"] });
    });
    expect(await screen.findByText("Polling paused — cached view active")).toBeInTheDocument();
    expect(screen.getByTestId("hero-saved")).toHaveTextContent("$4.70");
    expect(await screen.findByTestId("cost-chart-summary")).toBeInTheDocument();

    // Recover cleanly again
    statsFail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(screen.queryByText("Polling paused — cached view active")).not.toBeInTheDocument();
    });

    // Guard toggle produces Undo toast which reverts to prior guard value
    await user.click(screen.getByRole("button", { name: "Guard on" }));
    expect(await screen.findByText("Slot guard disabled")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(resetBodies).toEqual([
        JSON.stringify({ guard: false }),
        JSON.stringify({ guard: true }),
      ]);
    });
  });

  it("isolates a single crashing child chart behind ErrorBoundary and supports Undo on Ask clear", async () => {
    mockMotion(true);
    const user = userEvent.setup();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse([])));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    function BrokenChart(): JSX.Element {
      throw new Error("Chart NaN overflow");
    }

    const qc = createQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <div>
            <ErrorBoundary compact fallbackTitle="Cost chart unavailable">
              <BrokenChart />
            </ErrorBoundary>
            <div data-testid="healthy-sibling">Healthy KPI</div>
            <AskPage />
          </div>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByText("Cost chart unavailable")).toBeInTheDocument();
    expect(screen.getByTestId("healthy-sibling")).toBeInTheDocument();

    const textarea = screen.getByLabelText("Prompt");
    await user.type(textarea, "How much is Team?");
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(textarea).toHaveValue("");
    expect(await screen.findByText("Prompt cleared")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(textarea).toHaveValue("How much is Team?");
    errSpy.mockRestore();
  });
});
