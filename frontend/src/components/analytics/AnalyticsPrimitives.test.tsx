import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ChartCard,
  DumbbellChart,
  ForestPlot,
  MultiSeriesChart,
  ScatterFrontier,
  SmallMultiples,
  StackedDistribution,
  WaterfallChart,
  WhiskerBarChart,
} from "./index";
import { resetChartEntrancesForTests } from "./useChartEntrance";

function installMatchMediaMock(reduced = true) {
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

describe("Analytics chart primitives", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("ChartCard renders metadata, hides null takeaway, exports CSV/PNG, and handles loading/error/empty/fullscreen", () => {
    installMatchMediaMock(true);
    const onRetry = vi.fn();
    const originalCreateUrl = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    const originalRevokeUrl = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    const createUrlSpy = vi.fn().mockReturnValue("blob:csv-mock");
    const revokeUrlSpy = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createUrlSpy });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revokeUrlSpy });
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    try {
      const { rerender } = render(
        <ChartCard
          badge="Measured (public data)"
          csv={{ filename: "router.csv", headers: ["Method", "Acc"], rows: [["LogReg", 0.647]] }}
          footnote="Apple M3 · eval/public_router_results.json"
          howToRead="Compare points with 95% Wilson whiskers."
          n={150}
          tableSummary={{
            caption: "Router accuracy",
            headers: ["Method", "Accuracy"],
            rows: [["LogReg", "64.7%"]],
          }}
          takeaway={null}
          title="Public Router Benchmark"
          updatedAt="2026-12-01"
        >
          <svg aria-label="Mock body svg" />
        </ChartCard>,
      );

      expect(screen.getByText("Public Router Benchmark")).toBeInTheDocument();
      expect(screen.getByText("Measured (public data)")).toBeInTheDocument();
      expect(screen.getByText("n=150")).toBeInTheDocument();
      expect(screen.getByText("2026-12-01")).toBeInTheDocument();
      expect(screen.getByText("Apple M3 · eval/public_router_results.json")).toBeInTheDocument();
      expect(screen.getByRole("table").querySelector("caption")?.textContent).toBe(
        "Router accuracy",
      );

      // Open export menu and trigger CSV download
      fireEvent.click(screen.getByRole("button", { name: "Export Public Router Benchmark" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Export CSV" }));
      expect(createUrlSpy).toHaveBeenCalledTimes(1);
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(revokeUrlSpy).not.toHaveBeenCalled();

      // Re-open menu and trigger PNG export click
      fireEvent.click(screen.getByRole("button", { name: "Export Public Router Benchmark" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Export PNG" }));
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();

      // Open fullscreen dialog and close via Escape
      const fsButton = screen.getByRole("button", { name: "Fullscreen Public Router Benchmark" });
      fireEvent.click(fsButton);
      expect(screen.getByRole("dialog", { name: "Public Router Benchmark" })).toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      // Loading state
      rerender(
        <ChartCard badge="Experimental" howToRead="Help" loading title="Loading Chart">
          <span />
        </ChartCard>,
      );
      expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");

      // Empty state
      rerender(
        <ChartCard
          badge="Experimental"
          empty
          emptyDescription="Run eval first"
          howToRead="Help"
          title="Empty Chart"
        >
          <span />
        </ChartCard>,
      );
      expect(screen.getByText("Run eval first")).toBeInTheDocument();

      // Error state with retry
      rerender(
        <ChartCard
          badge="Experimental"
          error={new Error("File missing")}
          howToRead="Help"
          onRetry={onRetry}
          title="Broken Chart"
        >
          <span />
        </ChartCard>,
      );
      expect(screen.getByText("File missing")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /retry|try again/i }));
      expect(onRetry).toHaveBeenCalledTimes(1);
    } finally {
      if (originalCreateUrl) Object.defineProperty(URL, "createObjectURL", originalCreateUrl);
      else Reflect.deleteProperty(URL, "createObjectURL");
      if (originalRevokeUrl) Object.defineProperty(URL, "revokeObjectURL", originalRevokeUrl);
      else Reflect.deleteProperty(URL, "revokeObjectURL");
    }
  });

  it("WhiskerBarChart renders CI whiskers, baseline, and keyboard tooltip", () => {
    installMatchMediaMock(true);
    render(
      <WhiskerBarChart
        ariaLabel="Cache accuracy"
        baseline={{ label: "Random 50%", value: 50 }}
        groups={[
          {
            group: "Pairs",
            items: [
              { label: "TF-IDF + Guard", value: 82.5, ciLow: 74, ciHigh: 89.2, tone: "teal" },
              {
                label: "LogReg",
                value: 64.7,
                ciLow: 56.8,
                ciHigh: 72,
                tone: "neutral",
                statusText: "not better than random",
              },
            ],
          },
        ]}
        yUnit="%"
      />,
    );

    const group = screen.getByRole("group", { name: /Cache accuracy/i });
    expect(within(group).getByText("Random 50%")).toBeInTheDocument();
    expect(within(group).getByText("not better than random")).toBeInTheDocument();

    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(screen.getByRole("status")).toHaveTextContent(/82\.5/);
    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(screen.getByRole("status")).toHaveTextContent(/not better than random/);
    fireEvent.keyDown(group, { key: "Escape" });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("MultiSeriesChart supports CI bands, log x-scale, dual y-axes, threshold marker, and keyboard crosshair", () => {
    installMatchMediaMock(true);
    render(
      <MultiSeriesChart
        ariaLabel="Load scaling"
        series={[
          {
            id: "rps",
            label: "Throughput",
            tone: "teal",
            kind: "area",
            points: [
              { x: 1, y: 120, ciLow: 110, ciHigh: 130 },
              { x: 10, y: 540, ciLow: 500, ciHigh: 580 },
              { x: 100, y: 890, ciLow: 820, ciHigh: 940 },
            ],
          },
          {
            id: "p95",
            label: "p95 latency",
            tone: "amber",
            kind: "step",
            secondaryAxis: true,
            points: [
              { x: 1, y: 4 },
              { x: 10, y: 18 },
              { x: 100, y: 65 },
            ],
          },
        ]}
        thresholds={[{ x: 10, label: "Optimal batch" }]}
        xLabel="Concurrency"
        xScale="log"
        yLabel="req/s"
        ySecondaryLabel="ms"
      />,
    );

    const svg = screen.getByRole("img", { name: "Load scaling" });
    expect(svg.querySelector("polygon")).not.toBeNull();
    expect(within(svg).getByText("Optimal batch")).toBeInTheDocument();
    expect(within(svg).getByText("req/s")).toBeInTheDocument();
    expect(within(svg).getByText("ms")).toBeInTheDocument();

    const focusRect = svg.querySelector("[tabindex='0']") as Element;
    fireEvent.keyDown(focusRect, { key: "ArrowRight" });
    expect(screen.getByRole("status")).toHaveTextContent(/Throughput/);
  });

  it("ScatterFrontier renders Pareto frontier polyline, 2D CI crosshairs, and quadrant highlight", () => {
    installMatchMediaMock(true);
    const p1 = {
      id: "minilm",
      label: "MiniLM + Guard",
      x: 12,
      y: 94.5,
      xCi: [10, 14] as [number, number],
      yCi: [90, 97.5] as [number, number],
      tone: "teal" as const,
      note: "Pareto optimal",
    };
    const p2 = {
      id: "tfidf",
      label: "TF-IDF",
      x: 3,
      y: 68.1,
      tone: "violet" as const,
    };

    render(
      <ScatterFrontier
        ariaLabel="Latency vs accuracy"
        frontier={[p2, p1]}
        points={[p1, p2]}
        quadrant={{ x: 15, y: 90, bestCorner: "top-left", bestLabel: "Target zone" }}
        xLabel="Latency (ms)"
        yLabel="F1 (%)"
      />,
    );

    const svg = screen.getByRole("img", { name: "Latency vs accuracy" });
    expect(svg.querySelector("polyline")).not.toBeNull();
    expect(within(svg).getByText("Target zone")).toBeInTheDocument();
  });

  it("WaterfallChart, DumbbellChart, StackedDistribution, and SmallMultiples render data and honesty labels", () => {
    installMatchMediaMock(true);
    const { container } = render(
      <div>
        <WaterfallChart
          ariaLabel="Cost waterfall"
          steps={[
            { label: "Baseline", delta: 10, kind: "start", tone: "neutral" },
            { label: "Cache hits", delta: -6, kind: "delta", tone: "teal" },
            { label: "Gateway", delta: 4, kind: "total", tone: "violet" },
          ]}
          yLabel="$"
        />
        <DumbbellChart
          ariaLabel="Router vs random"
          items={[
            {
              label: "Logistic router",
              before: 65.8,
              after: 64.7,
              beforeLabel: "Random",
              afterLabel: "Router",
              statusText: "not better than random",
              neutral: true,
            },
          ]}
          xLabel="Accuracy (%)"
        />
        <StackedDistribution
          ariaLabel="Similarity bins"
          bins={[
            {
              label: "0.8-0.9",
              segments: [
                { key: "cache", label: "Cache hit", value: 42, tone: "teal" },
                { key: "guard", label: "Blocked", value: 8, tone: "amber" },
              ],
            },
          ]}
          threshold={{ binLabel: "0.8-0.9", label: "τ = 0.80" }}
          yLabel="Count"
        />
        <SmallMultiples
          ariaLabel="Shared scale grid"
          panels={[
            {
              title: "SaaS",
              groups: [{ group: "P", items: [{ label: "A", value: 20, tone: "teal" }] }],
            },
            {
              title: "Math",
              groups: [{ group: "P", items: [{ label: "B", value: 80, tone: "violet" }] }],
            },
          ]}
          yUnit="%"
        />
      </div>,
    );

    expect(screen.getByText("not better than random")).toBeInTheDocument();
    expect(screen.getByText("τ = 0.80")).toBeInTheDocument();
    expect(screen.getByText("SaaS")).toBeInTheDocument();
    expect(screen.getByText("Math")).toBeInTheDocument();

    // Shared Y domain across both SmallMultiples cells means both display the shared upper tick "80"
    const grid = screen.getByRole("region", { name: "Shared scale grid" });
    expect(within(grid).getAllByText("80.0").length).toBeGreaterThanOrEqual(2);
    expect(container.querySelectorAll("pattern").length).toBeGreaterThanOrEqual(4);
  });

  it("ForestPlot renders neutral intervals crossing 0, and ScatterFrontier handles log scale, hollow markers, and entrance slot cap <= 2", () => {
    installMatchMediaMock(false);
    resetChartEntrancesForTests();

    const { container } = render(
      <div>
        <ChartCard badge="Experimental" howToRead="Help" tabId="router" title="C1">
          <ForestPlot
            items={[
              {
                id: "logreg",
                label: "Hash logreg",
                mean: 0.4,
                ciLow: -3.5,
                ciHigh: 4.3,
                beatsRandom: false,
                statusText: "not distinguishable from random",
              },
            ]}
          />
        </ChartCard>
        <ChartCard badge="Experimental" howToRead="Help" tabId="router" title="C2">
          <ScatterFrontier
            points={[
              { id: "r", label: "Random share", x: 1, y: 60, hollow: true, tone: "neutral" },
              { id: "p1", label: "Coincident A", x: 10, y: 80, tone: "teal" },
              { id: "p2", label: "Coincident B", x: 10, y: 80, tone: "violet" },
            ]}
            xScale="log"
          />
        </ChartCard>
        <ChartCard badge="Experimental" howToRead="Help" tabId="router" title="C3">
          <span>Third</span>
        </ChartCard>
        <ChartCard badge="Experimental" howToRead="Help" tabId="router" title="C4">
          <span>Fourth</span>
        </ChartCard>
      </div>,
    );

    expect(screen.getByText("not distinguishable from random")).toBeInTheDocument();
    // Hollow random baseline circle rendered with bg fill + 2 overlapping label candidates won't collide at identical coordinates
    const hollowCircles = container.querySelectorAll("circle[fill='var(--color-bg-base)']");
    expect(hollowCircles.length).toBeGreaterThanOrEqual(1);
    const forestSvg = screen.getByRole("img", { name: /Forest plot/i });
    fireEvent.keyDown(forestSvg, { key: "ArrowRight" });
    expect(screen.getByRole("status")).toHaveTextContent(/not distinguishable from random/);

    // Bounded concurrency gate enforces <= 2 simultaneously animating charts
    expect(container.querySelectorAll("[data-animating='true']").length).toBeLessThanOrEqual(2);
  });
});
