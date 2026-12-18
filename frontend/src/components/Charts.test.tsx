import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resampleSeries } from "../lib/useMorphValues";
import { CacheHeatStrip } from "./CacheHeatStrip";
import { CostChart } from "./CostChart";
import { LatencyHistogram } from "./LatencyHistogram";
import { MAX_FLOW_PARTICLES, RequestFlowDiagram } from "./RequestFlowDiagram";
import { TierDonut } from "./TierDonut";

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

describe("Charts suite", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("CostChart supports keyboard crosshair scrubbing, empty/error states, and reduced motion", () => {
    mockMotion(true);
    const onRetry = vi.fn();

    const events = [
      {
        id: "ev-1",
        ts: 1700000000000,
        kind: "replay" as const,
        sampleIndex: 2,
        label: "Replay +300 started",
        detail: "Queued 300 benchmark prompts",
      },
    ];
    const { rerender } = render(
      <CostChart
        cumBase={[1, 2.5, 5.23]}
        cumCost={[0.1, 0.3, 0.53]}
        baselineEstimated
        events={events}
      />,
    );
    expect(screen.getByTestId("cost-chart-summary")).toHaveTextContent(
      "Gateway $0.53 vs Baseline $5.23 (est.)",
    );
    expect(screen.getByText("Sample 3/3: Gateway $0.53 · Baseline $5.23")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Cumulative spend series" })).toBeInTheDocument();

    const eventPin = screen.getByTestId("cost-event-replay");
    fireEvent.focus(eventPin);
    expect(screen.getByText(/Queued 300 benchmark prompts/)).toBeInTheDocument();
    fireEvent.blur(eventPin);

    const svg = screen.getByRole("img", { name: /Cumulative spend chart/ });
    svg.focus();
    fireEvent.keyDown(svg, { key: "ArrowLeft" });
    expect(screen.getByText("Sample 2/3: Gateway $0.30 · Baseline $2.50")).toBeInTheDocument();
    fireEvent.keyDown(svg, { key: "Home" });
    expect(screen.getByText("Sample 1/3: Gateway $0.10 · Baseline $1.00")).toBeInTheDocument();
    fireEvent.keyDown(svg, { key: "End" });
    expect(screen.getByText("Sample 3/3: Gateway $0.53 · Baseline $5.23")).toBeInTheDocument();

    rerender(<CostChart cumBase={[]} cumCost={[]} />);
    expect(screen.getByText("No data yet")).toBeInTheDocument();
    expect(screen.getByText("No spend data")).toBeInTheDocument();

    rerender(
      <CostChart cumBase={[]} cumCost={[]} error={new Error("Stats timeout")} onRetry={onRetry} />,
    );
    expect(screen.getByText("Stats timeout")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(<CostChart cumBase={[]} cumCost={[]} loading />);
    expect(screen.queryByText("Stats timeout")).not.toBeInTheDocument();
  });

  it("TierDonut renders accessible table and interactive focusable legend", async () => {
    mockMotion(false);
    const user = userEvent.setup();
    render(<TierDonut split={{ cache: 261, small: 24, large: 15 }} />);

    expect(screen.getByTestId("tier-donut-summary")).toHaveTextContent("300 total · 87.0% cache");
    expect(
      screen.getByRole("table", { name: "Request distribution by model tier" }),
    ).toBeInTheDocument();

    const cacheBtn = screen.getByRole("button", { name: /cache: 261/i });
    expect(cacheBtn).toHaveAttribute("aria-pressed", "false");
    await user.click(cacheBtn);
    expect(cacheBtn).toHaveAttribute("aria-pressed", "true");
    await user.click(cacheBtn);
    expect(cacheBtn).toHaveAttribute("aria-pressed", "false");
  });

  it("LatencyHistogram bins log buckets, exposes p50/p95 markers, and handles reduced motion", () => {
    mockMotion(true);
    const { container, unmount } = render(
      <LatencyHistogram latencies={[2, 5, 18, 250, 1400]} p50={18} p95={1400} />,
    );

    expect(screen.getByTestId("latency-histogram-summary")).toHaveTextContent(
      "p50 18 ms · p95 1.4 s (5 samples)",
    );
    expect(screen.getByRole("table", { name: "Latency histogram buckets" })).toBeInTheDocument();

    const bucketBar = screen.getByLabelText("10–30ms: 1 requests");
    expect(bucketBar.getAttribute("class")).not.toContain("animateBar");
    fireEvent.focus(bucketBar);
    expect(screen.getByText("Bucket 10–30ms: 1 requests")).toBeInTheDocument();
    expect(container.querySelector("[class*='animateBar']")).toBeNull();
    unmount();

    mockMotion(false);
    render(<LatencyHistogram latencies={[2, 5, 18, 250, 1400]} p50={18} p95={1400} />);
    expect(screen.getByLabelText("10–30ms: 1 requests").getAttribute("class")).not.toContain(
      "animateBar",
    );
  });

  it("RequestFlowDiagram adapts to configured backend tiers, enforces 120-particle cap + heavy density glow, and goes static under reduced motion", () => {
    const customTiers = [
      {
        key: "fast",
        label: "Fast",
        provider_model: "haiku",
        usd_per_m_input: 0.25,
        usd_per_m_output: 1.25,
      },
      {
        key: "reasoner",
        label: "Reasoner",
        provider_model: "o3-mini",
        usd_per_m_input: 1.1,
        usd_per_m_output: 4.4,
      },
    ];

    mockMotion(false);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const { unmount } = render(
      <RequestFlowDiagram
        blocked={4}
        requestRate={18}
        split={{ cache: 70, fast: 20, reasoner: 10 }}
        tiers={customTiers}
      />,
    );
    const stage = screen.getByTestId("request-flow-diagram");
    expect(MAX_FLOW_PARTICLES).toBe(120);
    expect(stage).toHaveAttribute("data-particle-cap", String(MAX_FLOW_PARTICLES));
    expect(stage).toHaveAttribute("data-flow-density-glow", "true");
    expect(stage).toHaveAttribute("data-flow-mode", "active");
    expect(resampleSeries([0, 10], 5)).toEqual([0, 2.5, 5, 7.5, 10]);
    expect(screen.getByRole("button", { name: /Fast: 20/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Reasoner: 10/i })).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Request flow lanes" })).toBeInTheDocument();
    unmount();

    mockMotion(true);
    render(
      <RequestFlowDiagram
        blocked={4}
        requestRate={18}
        split={{ cache: 70, fast: 20, reasoner: 10 }}
        tiers={customTiers}
      />,
    );
    expect(screen.getByTestId("request-flow-diagram")).toHaveAttribute("data-flow-mode", "static");
    unmount();

    mockMotion(false);
    render(
      <RequestFlowDiagram
        blocked={2}
        burstDelta={{ seq: 1, counts: { cache: 5, fast: 2, reasoner: 1 }, blocked: 2 }}
        lensCenterNode={<span data-testid="custom-lens-core">Orb</span>}
        requestRate={0}
        split={{ cache: 70, fast: 20, reasoner: 10 }}
        tiers={customTiers}
        variant="hero"
      />,
    );
    expect(screen.getByTestId("custom-lens-core")).toBeInTheDocument();
    expect(screen.getByText("2 blocked")).toBeInTheDocument();
  });

  it("CacheHeatStrip exposes time-window heat cells and keyboard inspection", () => {
    mockMotion(false);
    render(<CacheHeatStrip fallbackHitRate={0.6} hitSeries={[0.2, 0.55, 0.9]} />);
    expect(screen.getByTestId("cache-heat-summary")).toHaveTextContent(
      "Avg 55.0% · Peak 90.0% across 3 windows",
    );
    const slider = screen.getByRole("slider", { name: /Cache hit rate heat strip/i });
    fireEvent.focus(slider);
    expect(screen.getByText("Window 1/3: 20.0% hits")).toBeInTheDocument();
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(screen.getByText("Window 2/3: 55.0% hits")).toBeInTheDocument();
  });

  it("TierDonut renders custom configured tier names dynamically", () => {
    mockMotion(false);
    const tiers = [
      {
        key: "fast",
        label: "Fast Tier",
        provider_model: "phi-4",
        usd_per_m_input: 0.2,
        usd_per_m_output: 0.6,
      },
      {
        key: "deep",
        label: "Deep Tier",
        provider_model: "sonnet",
        usd_per_m_input: 3.0,
        usd_per_m_output: 15.0,
      },
    ];
    render(<TierDonut split={{ cache: 50, fast: 30, deep: 20 }} tiers={tiers} />);
    expect(screen.getByRole("button", { name: /fast: 30/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /deep: 20/i })).toBeInTheDocument();
  });
});
