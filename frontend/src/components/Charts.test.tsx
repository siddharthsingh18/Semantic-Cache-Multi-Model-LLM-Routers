import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CostChart } from "./CostChart";
import { LatencyHistogram } from "./LatencyHistogram";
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

    const { rerender } = render(
      <CostChart cumBase={[1, 2.5, 5.23]} cumCost={[0.1, 0.3, 0.53]} baselineEstimated />,
    );
    expect(screen.getByTestId("cost-chart-summary")).toHaveTextContent(
      "Gateway $0.53 vs Baseline $5.23 (est.)",
    );
    expect(screen.getByText("Sample 3/3: Gateway $0.53 · Baseline $5.23")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Cumulative spend series" })).toBeInTheDocument();

    const svg = screen.getByRole("img", { name: /Cumulative spend chart/ });
    svg.focus();
    fireEvent.keyDown(svg, { key: "ArrowLeft" });
    expect(screen.getByText("Sample 2/3: Gateway $0.30 · Baseline $2.50")).toBeInTheDocument();
    fireEvent.keyDown(svg, { key: "Home" });
    expect(screen.getByText("Sample 1/3: Gateway $0.10 · Baseline $1.00")).toBeInTheDocument();
    fireEvent.keyDown(svg, { key: "End" });
    expect(screen.getByText("Sample 3/3: Gateway $0.53 · Baseline $5.23")).toBeInTheDocument();

    rerender(<CostChart cumBase={[]} cumCost={[]} />);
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

    expect(screen.getByTestId("tier-donut-summary")).toHaveTextContent("300 total · 87% cache");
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
      "p50 18 ms · p95 1400 ms (5 samples)",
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
    expect(screen.getByLabelText("10–30ms: 1 requests").getAttribute("class")).toContain(
      "animateBar",
    );
  });
});
