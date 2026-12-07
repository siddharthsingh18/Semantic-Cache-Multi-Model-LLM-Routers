import { expect, test } from "@playwright/test";

const BASE_STATS = {
  n: 200,
  cost: 0.41,
  baseline: 3.6,
  baseline_cost_estimated: false,
  savings: 0.8861,
  hit_rate: 0.82,
  hit_series: [0.2, 0.35, 0.45, 0.52, 0.61, 0.72, 0.78, 0.84, 0.88, 0.9, 0.92, 0.95],
  p50: 4,
  p95: 290,
  accuracy: 0.95,
  split: { cache: 164, small: 22, large: 14 },
  wrong_cache_hits: 0,
  blocked: 12,
  cache_errors: 0,
  cum_cost: [0.08, 0.19, 0.31, 0.41],
  cum_base: [0.9, 1.8, 2.7, 3.6],
  latencies: [3, 4, 6, 9, 18, 120, 210, 290, 950, 3400],
  guard: true,
};

test.describe("Charts visual craft & accessibility", () => {
  test("renders gradient strokes, live pulsing head dot on new stats, request flow <= 200 particles, heat strip, frosted tooltips, and legend dimming", async ({
    page,
  }) => {
    let pollCount = 0;
    await page.route("**/healthz", (route) =>
      route.fulfill({ json: { status: "ok" }, status: 200 }),
    );
    await page.route("**/api/stats", (route) => {
      pollCount += 1;
      const payload =
        pollCount === 1
          ? BASE_STATS
          : {
              ...BASE_STATS,
              n: 420,
              cost: 0.62,
              baseline: 7.4,
              split: { cache: 360, small: 38, large: 22 },
              blocked: 24,
              cum_cost: [0.08, 0.19, 0.31, 0.41, 0.52, 0.62],
              cum_base: [0.9, 1.8, 2.7, 3.6, 5.5, 7.4],
            };
      return route.fulfill({ json: payload, status: 200 });
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });

    // CostChart gradient, glow, and live head dot pulsing on second poll
    await expect(page.getByTestId("cost-live-head-dot")).toBeVisible();
    await expect
      .poll(async () => page.getByTestId("cost-live-head").getAttribute("data-arrival-pulse"), {
        timeout: 6000,
      })
      .not.toBe("0");

    // Keyboard inspection on CostChart shows frosted-glass tooltip
    const costSvg = page.getByRole("img", { name: /Cumulative spend chart/i });
    await costSvg.focus();
    await expect(page.getByTestId("cost-chart-tooltip")).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("cost-chart-tooltip")).toContainText("Sample 5");

    // RequestFlowDiagram scrolls into view and runs <= 200 particles along SVG paths
    const flowDiagram = page.getByTestId("request-flow-diagram");
    await flowDiagram.scrollIntoViewIfNeeded();
    await expect(flowDiagram).toHaveAttribute("data-paused", "false");

    const particleCount = await page.getByTestId("flow-particle").count();
    expect(particleCount).toBeGreaterThan(10);
    expect(particleCount).toBeLessThanOrEqual(200);

    // Legend hover on RequestFlowDiagram dims other pills
    const flowLegend = page.getByRole("group", { name: "Request flow lane legend" });
    const cacheFlowPill = flowLegend.getByRole("button", { name: /Cache hits/i });
    const largeFlowPill = flowLegend.getByRole("button", { name: /Large model/i });
    await cacheFlowPill.hover();
    await expect(largeFlowPill).toHaveAttribute("data-dimmed", "true");
    await expect(page.getByTestId("flow-chart-tooltip")).toBeVisible();

    // Scrolling past the flow diagram pauses off-screen RAF animation
    await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight);
    });
    await expect(flowDiagram).toHaveAttribute("data-paused", "true");

    // CacheHeatStrip glowing cells, frosted tooltip, and legend dimming
    const heatStrip = page.getByTestId("cache-heat-strip");
    await heatStrip.scrollIntoViewIfNeeded();
    const cells = page.getByTestId("heat-cell");
    await expect(cells).toHaveCount(12);
    const heatSvg = page.getByRole("img", { name: /Cache hit heat strip/i });
    await heatSvg.focus();
    await expect(page.getByTestId("heat-strip-tooltip")).toContainText("Window 1 / 12");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("heat-strip-tooltip")).toContainText("Window 2 / 12");

    const hotLegend = page.getByRole("button", { name: /Hot \(≥ 80%\)/i });
    const coldLegend = page.getByRole("button", { name: /Cold \(< 25%\)/i });
    await hotLegend.hover();
    await expect(coldLegend).toHaveAttribute("data-dimmed", "true");
    await expect(cells.first()).toHaveAttribute("data-dimmed", "true");
  });

  test("shows static RequestFlowDiagram under reduced motion and fits 320px viewport without overflow", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/healthz", (route) =>
      route.fulfill({ json: { status: "ok" }, status: 200 }),
    );
    await page.route("**/api/stats", (route) => route.fulfill({ json: BASE_STATS, status: 200 }));

    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/", { waitUntil: "networkidle" });

    const flow = page.getByTestId("request-flow-diagram");
    await flow.scrollIntoViewIfNeeded();
    await expect(flow).toHaveAttribute("data-static", "true");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
