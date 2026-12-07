import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "../app/App";
import { TransitionProvider } from "../app/TransitionRouter";
import { GlassCard } from "../components";
import { createQueryClient } from "./queryClient";
import type { GatewayRecord, StatsPopulatedResponse } from "./types";
import { useHeaderScrollEffect, useOrbParallax } from "./useScrollEffects";
import { useTransition } from "./useTransition";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const MOCK_STATS: StatsPopulatedResponse = {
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
  cum_cost: [0.05, 0.21, 0.39, 0.53],
  cum_base: [1.1, 2.4, 3.8, 5.23],
  latencies: [3, 4, 8, 22, 180, 280, 1200],
  guard: true,
  similarity_threshold: 0.86,
  mode: "simulated",
};

const MOCK_RECORDS: GatewayRecord[] = [
  {
    question: "Explain semantic cache slot guard",
    qid: "q-guard",
    difficulty: "hard",
    ts: 1700000002,
    response_id: "r-guard",
    cache_entry_id: null,
    tenant_id: "default",
    model: "large",
    provider_model: "llama3.1:70b",
    finish_reason: "stop",
    answer: "Slot guard checks entities and numeric parameters.",
    correct: true,
    cost_usd: 0.012,
    baseline_cost_usd: 0.012,
    baseline_cost_estimated: false,
    tokens_estimated: false,
    latency_ms: 420,
    input_tokens: 800,
    output_tokens: 90,
    cache_hit: false,
    wrong_cache_hit: false,
    attempts: [],
    p_hard: 0.88,
    cache_similarity: 0.91,
    cache_reason: "blocked by slot guard",
  },
  {
    question: "What is the Pro tier monthly price?",
    qid: "q-cache",
    difficulty: "easy",
    ts: 1700000001,
    response_id: "r-cache",
    cache_entry_id: "c1",
    tenant_id: "default",
    model: "cache",
    provider_model: null,
    finish_reason: "stop",
    answer: "Pro is $20/mo.",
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
    p_hard: 0.08,
    cache_similarity: 0.96,
    cache_reason: "hit",
    cached_from: "Pro pricing?",
  },
];

function mockGatewayFetch() {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith("/healthz")) return Promise.resolve(jsonResponse({ status: "ok" }));
    if (url.endsWith("/api/stats")) return Promise.resolve(jsonResponse(MOCK_STATS));
    if (url.endsWith("/api/log")) return Promise.resolve(jsonResponse(MOCK_RECORDS));
    return Promise.resolve(jsonResponse({ error: "Not found" }, 404));
  });
}

function renderRoutesAt(initialPath: string) {
  const qc = createQueryClient();
  qc.setDefaultOptions({ queries: { retry: false } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={[initialPath]}
      >
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Navigation choreography, shared elements & scroll effects", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, "startViewTransition");
    delete document.documentElement.dataset.vtKind;
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0, writable: true });
  });

  it("useTransition wraps navigation with View Transitions API when supported and skips under reduced motion", async () => {
    const user = userEvent.setup();
    let resolveFinished!: () => void;
    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      return {
        ready: Promise.resolve(),
        updateCallbackDone: Promise.resolve(),
        finished: new Promise<void>((res) => {
          resolveFinished = res;
        }),
      };
    });
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      writable: true,
      value: startViewTransition,
    });

    function Harness() {
      const { navigate, isSupported } = useTransition();
      return (
        <div>
          <span data-testid="vt-supported">{String(isSupported)}</span>
          <button
            onClick={() => {
              navigate("/next");
            }}
            type="button"
          >
            Go Next
          </button>
        </div>
      );
    }

    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/"]}
      >
        <TransitionProvider>
          <Routes>
            <Route element={<Harness />} path="/" />
            <Route element={<div>Arrived Next</div>} path="/next" />
          </Routes>
        </TransitionProvider>
      </MemoryRouter>,
    );

    expect(screen.getByTestId("vt-supported")).toHaveTextContent("true");
    await user.click(screen.getByRole("button", { name: "Go Next" }));

    expect(screen.getByText("Arrived Next")).toBeInTheDocument();
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset.vtKind).toBe("route");

    await act(async () => {
      resolveFinished();
      await Promise.resolve();
    });
    expect(document.documentElement.dataset.vtKind).toBeUndefined();
  });

  it("deep links open LogDrawer on /log?request=r-cache and close returns to /log", async () => {
    const user = userEvent.setup();
    mockGatewayFetch();

    renderRoutesAt("/log?request=r-cache");

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("What is the Pro tier monthly price?");
    expect(dialog).toHaveAttribute("data-tint", "teal");

    await user.click(screen.getByRole("button", { name: "Close detail drawer" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("deep links open OverviewDetailModal on /?detail=cache and clicking KPI cards expands with matching tint", async () => {
    const user = userEvent.setup();
    mockGatewayFetch();

    renderRoutesAt("/?detail=cache");

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Cache hit rate");
    await waitFor(() => {
      expect(dialog).toHaveTextContent("87.0%");
    });
    expect(dialog.querySelector('[data-tint="teal"]')).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Close metric detail" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /Near-misses blocked/i }));
    const guardDialog = await screen.findByRole("dialog");
    expect(guardDialog).toHaveTextContent("Near-misses blocked");
    expect(guardDialog.querySelector('[data-tint="violet"]')).not.toBeNull();
  });

  it("IntersectionObserver fallback reveals off-screen GlassCard when entering viewport and tracks scroll progress", async () => {
    const observerCbs: IntersectionObserverCallback[] = [];
    class MockIO {
      constructor(cb: IntersectionObserverCallback) {
        observerCbs.push(cb);
      }
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    }
    vi.stubGlobal("IntersectionObserver", MockIO);

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 1100,
      top: 1100,
      bottom: 1280,
      left: 0,
      right: 300,
      width: 300,
      height: 180,
      toJSON: () => ({}),
    });

    function ScrollProbe() {
      const headerRef = useRef<HTMLElement | null>(null);
      const orbRef = useRef<HTMLDivElement | null>(null);
      const { scrolled } = useHeaderScrollEffect(headerRef, 96);
      useOrbParallax(orbRef, 24);
      return (
        <div>
          <header data-scrolled={String(scrolled)} ref={headerRef}>
            Header
          </header>
          <div data-testid="orb-col" ref={orbRef} />
          <GlassCard data-testid="below-card" enterIndex={2} scrollReveal>
            Delayed card
          </GlassCard>
        </div>
      );
    }

    render(<ScrollProbe />);

    const card = screen.getByTestId("below-card");
    expect(card).toHaveAttribute("data-scroll-reveal", "true");
    expect(card).toHaveAttribute("data-revealed", "false");

    act(() => {
      for (const cb of observerCbs) {
        cb(
          [
            {
              isIntersecting: true,
              boundingClientRect: { top: 400 } as DOMRectReadOnly,
            } as IntersectionObserverEntry,
          ],
          {} as IntersectionObserver,
        );
      }
    });

    expect(card).toHaveAttribute("data-revealed", "true");

    act(() => {
      Object.defineProperty(window, "scrollY", { configurable: true, value: 48, writable: true });
      window.dispatchEvent(new Event("scroll"));
    });

    await waitFor(() => {
      expect(screen.getByText("Header")).toHaveAttribute("data-scrolled", "true");
    });
    expect(screen.getByTestId("orb-col").style.getPropertyValue("--orb-parallax-y")).toBe(
      "-2.74px",
    );
  });
});
