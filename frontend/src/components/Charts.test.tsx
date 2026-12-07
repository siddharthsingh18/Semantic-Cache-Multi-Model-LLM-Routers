import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CacheHeatStrip } from "./CacheHeatStrip";
import { CostChart } from "./CostChart";
import { LatencyHistogram } from "./LatencyHistogram";
import { MAX_FLOW_PARTICLES } from "./chartHelpers";
import { RequestFlowDiagram } from "./RequestFlowDiagram";
import { TierDonut } from "./TierDonut";

function mockMatchMedia(reduced: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("prefers-reduced-motion") ? reduced : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

describe("SVG Charts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("CostChart", () => {
    it("supports loading, empty, and error states with retry", async () => {
      const user = userEvent.setup();
      const onRetry = vi.fn();

      const { rerender } = render(<CostChart cumBase={[]} cumCost={[]} loading />);
      expect(screen.getByRole("heading", { name: "Cumulative spend" })).toBeInTheDocument();

      rerender(<CostChart cumBase={[]} cumCost={[]} />);
      expect(screen.getByRole("heading", { name: "No spend data" })).toBeInTheDocument();

      rerender(
        <CostChart
          cumBase={[]}
          cumCost={[]}
          error={new Error("Stats offline")}
          onRetry={onRetry}
        />,
      );
      expect(screen.getByRole("alert")).toHaveTextContent("Stats offline");
      await user.click(screen.getByRole("button", { name: "Retry" }));
      expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it("renders gradient strokes, glow, pulsing head dot on new data, frosted tooltip, legend dimming, and keyboard inspection", async () => {
      const user = userEvent.setup();
      const { container, rerender } = render(
        <CostChart cumBase={[2.5, 5.23]} cumCost={[0.1, 0.53]} />,
      );

      const svg = screen.getByRole("img", { name: /Cumulative spend chart/i });
      expect(svg).toBeInTheDocument();
      expect(screen.getByTestId("cost-chart-readout")).toHaveTextContent("Gateway $0.53");
      expect(screen.getByTestId("cost-chart-readout")).toHaveTextContent("Always-large $5.23");

      // Gradient stroke and blur glow filter present
      expect(container.querySelectorAll("linearGradient").length).toBeGreaterThanOrEqual(3);
      expect(container.querySelector("filter feGaussianBlur")).toBeInTheDocument();
      expect(screen.getByTestId("cost-live-head-dot")).toBeInTheDocument();

      // Visually hidden table contains both samples
      expect(screen.getByRole("table")).toHaveTextContent("$0.10");
      expect(screen.getByRole("table")).toHaveTextContent("$5.23");

      // New data triggers arrival pulse on live head dot
      expect(screen.getByTestId("cost-live-head")).toHaveAttribute("data-arrival-pulse", "0");
      rerender(<CostChart cumBase={[2.5, 5.23, 7.1]} cumCost={[0.1, 0.53, 0.68]} />);
      expect(screen.getByTestId("cost-live-head")).toHaveAttribute("data-arrival-pulse", "1");
      expect(screen.getByTestId("cost-live-head-pulse")).toBeInTheDocument();

      // Hovering a legend item dims the other legend button
      const gwBtn = screen.getByRole("button", { name: /Gateway \$0\.68/i });
      const baseBtn = screen.getByRole("button", { name: /Always-large \$7\.10/i });
      fireEvent.mouseEnter(gwBtn);
      expect(baseBtn.className).toMatch(/legendPillDim/);
      fireEvent.mouseLeave(gwBtn);

      // Focus activates crosshair + frosted tooltip at latest sample, ArrowLeft steps back
      act(() => {
        svg.focus();
      });
      expect(screen.getByTestId("cost-crosshair")).toBeInTheDocument();
      expect(screen.getByTestId("cost-chart-tooltip")).toHaveTextContent("Sample 3 / 3");
      await user.keyboard("{ArrowLeft}");
      expect(screen.getByTestId("cost-chart-readout")).toHaveTextContent("Gateway $0.53");
      expect(screen.getByTestId("cost-chart-readout")).toHaveTextContent("Always-large $5.23");
      expect(screen.getByTestId("cost-chart-tooltip")).toHaveTextContent("Sample 2 / 3");
    });

    it("updates SVG viewBox when ResizeObserver reports a new width", () => {
      let observerCallback: ResizeObserverCallback | null = null;
      class MockResizeObserver {
        constructor(cb: ResizeObserverCallback) {
          observerCallback = cb;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
      vi.stubGlobal("ResizeObserver", MockResizeObserver);
      vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
        cb(0);
        return 1;
      });

      render(<CostChart cumBase={[1, 2]} cumCost={[0.1, 0.2]} />);
      const svg = screen.getByRole("img", { name: /Cumulative spend chart/i });

      act(() => {
        observerCallback?.(
          [{ contentRect: { width: 720 } } as ResizeObserverEntry],
          {} as ResizeObserver,
        );
      });

      expect(svg.getAttribute("viewBox")).toBe("0 0 720 230");
    });
  });

  describe("TierDonut", () => {
    it("supports loading, empty, error states, legend dimming, frosted tooltip, and keyboard access", async () => {
      const user = userEvent.setup();
      const onRetry = vi.fn();

      const { rerender } = render(<TierDonut loading split={{}} />);
      expect(screen.getByRole("heading", { name: "Where requests went" })).toBeInTheDocument();

      rerender(<TierDonut split={{ cache: 0, small: 0, large: 0 }} />);
      expect(screen.getByRole("heading", { name: "No tier split" })).toBeInTheDocument();

      rerender(<TierDonut error={new Error("Split failed")} onRetry={onRetry} split={{}} />);
      await user.click(screen.getByRole("button", { name: "Retry" }));
      expect(onRetry).toHaveBeenCalledTimes(1);

      rerender(<TierDonut split={{ cache: 261, small: 24, large: 15 }} />);
      expect(screen.getByTestId("donut-centre-value")).toHaveTextContent("300");
      expect(screen.getByTestId("donut-centre-label")).toHaveTextContent("requests");

      const cacheBtn = screen.getByRole("button", { name: /Served from cache/i });
      const smallBtn = screen.getByRole("button", { name: /Small model/i });
      fireEvent.focus(cacheBtn);
      expect(screen.getByTestId("donut-centre-value")).toHaveTextContent("261");
      expect(screen.getByTestId("donut-centre-label")).toHaveTextContent("cache (87%)");
      expect(smallBtn).toHaveAttribute("data-dimmed", "true");
      expect(screen.getByTestId("donut-chart-tooltip")).toHaveTextContent("Served from cache");
    });
  });

  describe("LatencyHistogram", () => {
    it("renders log-scale buckets, p50/p95 markers, frosted tooltip, legend dimming, keyboard access, and table", async () => {
      const user = userEvent.setup();
      const onRetry = vi.fn();

      const { rerender } = render(<LatencyHistogram latencies={[]} loading p50={0} p95={0} />);
      expect(screen.getByRole("heading", { name: "Latency distribution" })).toBeInTheDocument();

      rerender(<LatencyHistogram latencies={[]} p50={0} p95={0} />);
      expect(screen.getByRole("heading", { name: "No latency data" })).toBeInTheDocument();

      rerender(
        <LatencyHistogram
          error={new Error("Hist failed")}
          latencies={[]}
          onRetry={onRetry}
          p50={0}
          p95={0}
        />,
      );
      await user.click(screen.getByRole("button", { name: "Retry" }));
      expect(onRetry).toHaveBeenCalledTimes(1);

      rerender(
        <LatencyHistogram latencies={[2, 5, 15, 50, 200, 600, 2000, 5000]} p50={4} p95={280} />,
      );

      const svg = screen.getByRole("img", { name: /Latency histogram/i });
      expect(svg).toBeInTheDocument();
      expect(screen.getByTestId("latency-p50-marker")).toHaveTextContent("p50 4ms");
      expect(screen.getByTestId("latency-p95-marker")).toHaveTextContent("p95 280ms");
      expect(screen.getByRole("table")).toHaveTextContent("1ms–3ms");
      expect(screen.getByRole("table")).toHaveTextContent("3s–10s");

      // Keyboard navigation reveals frosted tooltip
      act(() => {
        svg.focus();
      });
      expect(screen.getByTestId("latency-chart-tooltip")).toBeInTheDocument();
      await user.keyboard("{ArrowRight}");
      expect(screen.getByTestId("latency-chart-tooltip")).toHaveTextContent("3ms–10ms");

      // Hovering a legend pill dims the others
      const cachePill = screen.getByRole("button", { name: /Cache \(≤30ms\)/i });
      const largePill = screen.getByRole("button", { name: /Large \(≥3s\)/i });
      fireEvent.mouseEnter(cachePill);
      expect(largePill).toHaveAttribute("data-dimmed", "true");
    });
  });

  describe("RequestFlowDiagram", () => {
    it("ties particles to request rate capped at 200, pauses off-screen, supports reduced motion, legend dimming, and keyboard access", async () => {
      const user = userEvent.setup();
      let ioCallback: IntersectionObserverCallback | null = null;
      class MockIO {
        constructor(cb: IntersectionObserverCallback) {
          ioCallback = cb;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
      vi.stubGlobal("IntersectionObserver", MockIO);

      const { rerender } = render(
        <RequestFlowDiagram
          blocked={14}
          guardEnabled
          hitRate={0.87}
          requestRateRpm={40}
          split={{ cache: 261, small: 24, large: 15 }}
          total={300}
        />,
      );

      const lowRateCount = screen.getAllByTestId("flow-particle").length;
      expect(lowRateCount).toBeGreaterThan(10);

      // Extremely high request rate is strictly capped at 200 particles
      rerender(
        <RequestFlowDiagram
          blocked={40}
          guardEnabled
          hitRate={0.87}
          requestRateRpm={1800}
          split={{ cache: 261, small: 24, large: 15 }}
          total={300}
        />,
      );
      expect(screen.getAllByTestId("flow-particle").length).toBe(MAX_FLOW_PARTICLES);
      expect(screen.getByTestId("request-flow-diagram")).toHaveAttribute("data-paused", "false");

      // Contains distinct cache and blocked particles
      expect(
        screen
          .getAllByTestId("flow-particle")
          .some((el) => el.getAttribute("data-lane") === "cache"),
      ).toBe(true);
      expect(
        screen
          .getAllByTestId("flow-particle")
          .some((el) => el.getAttribute("data-lane") === "blocked"),
      ).toBe(true);

      // IntersectionObserver off-screen pauses animation
      act(() => {
        ioCallback?.(
          [{ isIntersecting: false } as IntersectionObserverEntry],
          {} as IntersectionObserver,
        );
      });
      expect(screen.getByTestId("request-flow-diagram")).toHaveAttribute("data-paused", "true");

      // Legend hover dims others and opens frosted tooltip
      const cachePill = screen.getByRole("button", { name: /Cache hits 261/i });
      const largePill = screen.getByRole("button", { name: /Large model 15/i });
      fireEvent.mouseEnter(cachePill);
      expect(largePill).toHaveAttribute("data-dimmed", "true");
      expect(screen.getByTestId("flow-chart-tooltip")).toHaveTextContent("Cache hits");
      fireEvent.mouseLeave(cachePill);

      // Keyboard inspection & summary table
      const svg = screen.getByRole("img", { name: /Request flow diagram/i });
      act(() => {
        svg.focus();
      });
      await user.keyboard("{ArrowRight}");
      expect(screen.getByTestId("flow-chart-tooltip")).toHaveTextContent("Guard blocks");
      expect(screen.getByRole("table")).toHaveTextContent("Amber deflection");

      // Reduced motion shows static snapshot
      cleanup();
      mockMatchMedia(true);
      render(
        <RequestFlowDiagram
          blocked={14}
          guardEnabled
          hitRate={0.87}
          requestRateRpm={120}
          split={{ cache: 261, small: 24, large: 15 }}
          total={300}
        />,
      );
      expect(screen.getByTestId("request-flow-diagram")).toHaveAttribute("data-static", "true");
    });
  });

  describe("CacheHeatStrip", () => {
    it("renders soft glowing cells, legend dimming, frosted tooltip, keyboard access, and summary table", async () => {
      const user = userEvent.setup();
      render(
        <CacheHeatStrip
          cumBase={[1, 2, 3, 4]}
          cumCost={[0.8, 1.1, 1.2, 1.25]}
          hitRate={0.82}
          hitSeries={[0.15, 0.4, 0.65, 0.92]}
          total={200}
        />,
      );

      const cells = screen.getAllByTestId("heat-cell");
      expect(cells).toHaveLength(4);
      expect(cells[0]).toHaveAttribute("data-band", "cold");
      expect(cells[3]).toHaveAttribute("data-band", "hot");

      // Legend hover dims non-matching cells and other pills
      const hotPill = screen.getByRole("button", { name: /Hot \(≥ 80%\)/i });
      const coldPill = screen.getByRole("button", { name: /Cold \(< 25%\)/i });
      fireEvent.mouseEnter(hotPill);
      expect(coldPill).toHaveAttribute("data-dimmed", "true");
      expect(cells[0]).toHaveAttribute("data-dimmed", "true");
      expect(cells[3]).toHaveAttribute("data-dimmed", "false");
      fireEvent.mouseLeave(hotPill);

      // Keyboard access navigates cells and shows frosted glass tooltip
      const heatSvg = screen.getByRole("img", { name: /Cache hit heat strip/i });
      act(() => {
        heatSvg.focus();
      });
      expect(screen.getByTestId("heat-strip-tooltip")).toHaveTextContent("15%");
      await user.keyboard("{ArrowRight}");
      expect(screen.getByTestId("heat-strip-tooltip")).toHaveTextContent("40%");

      // Summary table present
      expect(screen.getByRole("table")).toHaveTextContent("92%");
    });
  });
});
