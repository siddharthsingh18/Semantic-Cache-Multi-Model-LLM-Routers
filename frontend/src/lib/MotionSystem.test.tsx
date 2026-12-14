import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../app/AppShell";
import { GlassCard, HeadlineReveal, Tabs } from "../components";
import { OverviewPage } from "../features/overview/OverviewPage";
import { createQueryClient } from "./queryClient";
import { computeFlipTransform, runViewTransition } from "./viewTransitions";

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

describe("Motion system", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("HeadlineReveal splits wrapped lines via ResizeObserver and falls back to static text on reduced motion", () => {
    mockMotion(false);
    let roCallback: ResizeObserverCallback | null = null;
    class MockRO implements ResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        roCallback = cb;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal("ResizeObserver", MockRO);

    let wrapMode = false;
    const origOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
    Object.defineProperty(HTMLElement.prototype, "offsetTop", {
      configurable: true,
      get() {
        const el = this as HTMLElement;
        if (el.dataset.lineCount !== undefined) return 0;
        if (wrapMode && el.textContent === "cleanly.") return 44;
        return 0;
      },
    });

    const { unmount } = render(<HeadlineReveal>Spend less. Answer cleanly.</HeadlineReveal>);
    const h1 = screen.getByRole("heading", { name: "Spend less. Answer cleanly." });
    expect(h1).toHaveAttribute("data-reduced", "false");
    expect(h1).toHaveAttribute("data-line-count", "1");

    wrapMode = true;
    act(() => {
      roCallback?.([], {} as ResizeObserver);
    });
    expect(h1).toHaveAttribute("data-line-count", "2");
    unmount();

    mockMotion(true);
    render(<HeadlineReveal>Spend less. Answer cleanly.</HeadlineReveal>);
    const reducedHeading = screen.getByRole("heading", { name: "Spend less. Answer cleanly." });
    expect(reducedHeading).toHaveAttribute("data-reduced", "true");

    if (origOffsetTop) {
      Object.defineProperty(HTMLElement.prototype, "offsetTop", origOffsetTop);
    }
  });

  it("GlassCard applies 60 ms stagger index when motion is active and omits stagger under reduced motion", () => {
    mockMotion(false);
    const { unmount } = render(
      <GlassCard data-testid="stagger-card" enterIndex={3} pressable>
        Hello
      </GlassCard>,
    );
    const card = screen.getByTestId("stagger-card");
    expect(card).toHaveAttribute("data-enter-index", "3");
    expect(card).toHaveAttribute("data-pressable", "true");
    unmount();

    mockMotion(true);
    render(
      <GlassCard data-testid="stagger-card" enterIndex={3} pressable>
        Hello
      </GlassCard>,
    );
    expect(screen.getByTestId("stagger-card")).not.toHaveAttribute("data-enter-index");
  });

  it("glides Tabs indicator and AppShell nav indicator via active index transform", async () => {
    mockMotion(false);
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <Tabs
        ariaLabel="Motion test tabs"
        items={[
          { id: "a", label: "First" },
          { id: "b", label: "Second" },
        ]}
        onChange={onChange}
        value="b"
      />,
    );

    const indicator = screen.getByTestId("tabs-gliding-indicator");
    expect(indicator).toHaveAttribute("data-active-index", "1");
    expect(indicator.style.transform).toContain("translate3d(");

    await user.click(screen.getByRole("tab", { name: "First" }));
    expect(onChange).toHaveBeenCalledWith("a");
  });

  it("uses View Transitions API when supported, falls back to transform FLIP, and expands Overview KPI cards", async () => {
    mockMotion(false);
    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      return { finished: Promise.resolve() };
    });

    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      value: startViewTransition,
    });
    const ran = vi.fn();
    expect(runViewTransition(ran, false)).toEqual({ mode: "view-transition" });
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(ran).toHaveBeenCalledTimes(1);

    // Without View Transitions API -> falls back to transform mode + computeFlipTransform
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      value: undefined,
    });
    expect(runViewTransition(ran, false)).toEqual({ mode: "transform" });
    expect(computeFlipTransform(null, null)).toBe("translate3d(0, 18px, 0) scale(0.96)");
    expect(runViewTransition(ran, true)).toEqual({ mode: "instant" });

    // Full integration on OverviewPage card -> KPI detail expand -> Esc closes & restores focus
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url === "/healthz") {
          return Promise.resolve(
            new Response(JSON.stringify({ status: "ok" }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          );
        }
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
      }),
    );

    const qc = createQueryClient();
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
          initialEntries={["/"]}
        >
          <AppShell />
          <OverviewPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("nav-gliding-indicator")).toHaveAttribute("data-active-index", "0");

    const kpiCard = await screen.findByTestId("kpi-card-requests");
    await user.click(kpiCard);

    const modal = await screen.findByTestId("kpi-detail-modal");
    expect(modal).toHaveAttribute("data-transition-mode", "transform");
    expect(screen.getByRole("heading", { name: "Routed Requests" })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("kpi-detail-modal")).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(kpiCard);
  });
});
