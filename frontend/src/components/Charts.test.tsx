import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CostChart } from "./CostChart";
import { LatencyHistogram } from "./LatencyHistogram";
import { TierDonut } from "./TierDonut";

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
      expect(screen.getByRole("heading", { name: "No spend data yet" })).toBeInTheDocument();

      rerender(
        <CostChart
          cumBase={[]}
          cumCost={[]}
          error={new Error("Stats offline")}
          onRetry={onRetry}
        />,
      );
      expect(screen.getByRole("alert")).toHaveTextContent("Stats offline");
      await user.click(screen.getByRole("button", { name: "Try again" }));
      expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it("renders accessible table, gradient fill, and keyboard crosshair inspection", async () => {
      const user = userEvent.setup();
      render(<CostChart cumBase={[2.5, 5.23]} cumCost={[0.1, 0.53]} />);

      const svg = screen.getByRole("img", { name: /Cumulative spend chart/i });
      expect(svg).toBeInTheDocument();
      expect(screen.getByTestId("cost-chart-readout")).toHaveTextContent("Gateway $0.53");
      expect(screen.getByTestId("cost-chart-readout")).toHaveTextContent("Always-large $5.23");

      // Visually hidden table contains both samples
      expect(screen.getByRole("table")).toHaveTextContent("$0.10");
      expect(screen.getByRole("table")).toHaveTextContent("$5.23");

      // Focus activates crosshair at latest sample, ArrowLeft steps back to sample 0
      act(() => {
        svg.focus();
      });
      expect(screen.getByTestId("cost-crosshair")).toBeInTheDocument();
      await user.keyboard("{ArrowLeft}");
      expect(screen.getByTestId("cost-chart-readout")).toHaveTextContent("Gateway $0.10");
      expect(screen.getByTestId("cost-chart-readout")).toHaveTextContent("Always-large $2.50");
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
    it("supports loading, empty, error states and keyboard-focusable legend", async () => {
      const user = userEvent.setup();
      const onRetry = vi.fn();

      const { rerender } = render(<TierDonut loading split={{}} />);
      expect(screen.getByRole("heading", { name: "Where requests went" })).toBeInTheDocument();

      rerender(<TierDonut split={{ cache: 0, small: 0, large: 0 }} />);
      expect(screen.getByRole("heading", { name: "No routed requests yet" })).toBeInTheDocument();

      rerender(<TierDonut error={new Error("Split failed")} onRetry={onRetry} split={{}} />);
      await user.click(screen.getByRole("button", { name: "Try again" }));
      expect(onRetry).toHaveBeenCalledTimes(1);

      rerender(<TierDonut split={{ cache: 261, small: 24, large: 15 }} />);
      expect(screen.getByTestId("donut-centre-value")).toHaveTextContent("300");
      expect(screen.getByTestId("donut-centre-label")).toHaveTextContent("requests");

      const cacheBtn = screen.getByRole("button", { name: /Served from cache/i });
      fireEvent.focus(cacheBtn);
      expect(screen.getByTestId("donut-centre-value")).toHaveTextContent("261");
      expect(screen.getByTestId("donut-centre-label")).toHaveTextContent("cache (87%)");
    });
  });

  describe("LatencyHistogram", () => {
    it("renders log-scale buckets, p50/p95 markers, table, and empty/error states", async () => {
      const user = userEvent.setup();
      const onRetry = vi.fn();

      const { rerender } = render(<LatencyHistogram latencies={[]} loading p50={0} p95={0} />);
      expect(screen.getByRole("heading", { name: "Latency distribution" })).toBeInTheDocument();

      rerender(<LatencyHistogram latencies={[]} p50={0} p95={0} />);
      expect(screen.getByRole("heading", { name: "No latency samples yet" })).toBeInTheDocument();

      rerender(
        <LatencyHistogram
          error={new Error("Hist failed")}
          latencies={[]}
          onRetry={onRetry}
          p50={0}
          p95={0}
        />,
      );
      await user.click(screen.getByRole("button", { name: "Try again" }));
      expect(onRetry).toHaveBeenCalledTimes(1);

      rerender(
        <LatencyHistogram latencies={[2, 5, 15, 50, 200, 600, 2000, 5000]} p50={4} p95={280} />,
      );

      expect(screen.getByRole("img", { name: /Latency histogram/i })).toBeInTheDocument();
      expect(screen.getByTestId("latency-p50-marker")).toHaveTextContent("p50 4ms");
      expect(screen.getByTestId("latency-p95-marker")).toHaveTextContent("p95 280ms");
      expect(screen.getByRole("table")).toHaveTextContent("1ms–3ms");
      expect(screen.getByRole("table")).toHaveTextContent("3s–10s");
    });
  });
});
