import { expect, test } from "@playwright/test";

const MOCK_STATS = {
  n: 260,
  cost: 0.5,
  baseline: 2.4,
  baseline_cost_estimated: false,
  savings: 0.79,
  hit_rate: 0.65,
  p50: 12,
  p95: 240,
  accuracy: 0.95,
  split: { cache: 170, small: 50, large: 40 },
  wrong_cache_hits: 0,
  blocked: 4,
  cache_errors: 0,
  cum_cost: [0.1, 0.5],
  cum_base: [0.8, 2.4],
  latencies: [4, 240],
  guard: true,
};

function makeLogRows(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    question: `Query #${String(i)}: Compare Redis semantic caching latency vs FAISS ANN index`,
    qid: `q-${String(i)}`,
    difficulty: i % 3 === 0 ? "hard" : "easy",
    ts: 1755864000 + i * 5,
    response_id: `resp-${String(i)}`,
    cache_entry_id: i % 2 === 0 ? `ce-${String(i)}` : null,
    tenant_id: "default",
    model: i % 2 === 0 ? "cache" : i % 3 === 0 ? "large" : "small",
    provider_model: "gpt-4o-mini",
    finish_reason: "stop",
    answer: "Sample cached or routed response payload.",
    correct: true,
    cost_usd: i % 2 === 0 ? 0 : 0.004,
    baseline_cost_usd: 0.012,
    baseline_cost_estimated: false,
    tokens_estimated: false,
    latency_ms: i % 2 === 0 ? 4 : 240,
    input_tokens: 20,
    output_tokens: 30,
    cache_hit: i % 2 === 0,
    wrong_cache_hit: false,
    attempts: [],
    cache_similarity: i % 2 === 0 ? 0.94 : 0.42,
    cache_reason: i % 2 === 0 ? "semantic_match" : "below_threshold",
    p_hard: (i % 10) / 10,
  }));
}

test.describe("FrameBudget, compositor hygiene & debug overlay", () => {
  test("scrolls 260-row Log page on 4x-throttled mobile with zero >50ms long tasks, <=3 backdrop layers, and working Alt+Shift+D overlay", async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

    await page.route("**/healthz", (route) =>
      route.fulfill({ json: { status: "ok" }, status: 200 }),
    );
    await page.route("**/api/stats", (route) => route.fulfill({ json: MOCK_STATS, status: 200 }));
    await page.route("**/api/log*", (route) =>
      route.fulfill({ json: makeLogRows(260), status: 200 }),
    );

    await page.addInitScript(() => {
      (window as unknown as { __longTasks?: Array<{ duration: number }> }).__longTasks = [];
      try {
        new PerformanceObserver((list) => {
          const target =
            (window as unknown as { __longTasks?: Array<{ duration: number }> }).__longTasks ?? [];
          for (const entry of list.getEntries()) {
            target.push({ duration: entry.duration });
          }
        }).observe({ type: "longtask", buffered: true });
      } catch {
        // Ignore if unsupported
      }
    });

    await page.goto("/log", { waitUntil: "networkidle" });
    await page.getByText(/Query #0/).waitFor({ state: "visible" });
    await page.waitForTimeout(250);

    // Toggle hidden debug overlay with Alt+Shift+D
    await expect(page.getByTestId("perf-debug-overlay")).toHaveCount(0);
    await page.keyboard.press("Alt+Shift+KeyD");
    const overlay = page.getByTestId("perf-debug-overlay");
    await expect(overlay).toBeVisible();
    await expect(page.getByTestId("debug-fps")).toContainText("fps");
    await expect(page.getByTestId("debug-tier")).toContainText("/4");
    await page.keyboard.press("Alt+Shift+KeyD");
    await expect(page.getByTestId("perf-debug-overlay")).toHaveCount(0);

    // Clear initial mount long tasks, then record Chrome trace during intensive Log scroll
    await page.evaluate(() => {
      (window as unknown as { __longTasks?: Array<{ duration: number }> }).__longTasks = [];
    });

    const traceEvents: Array<{ name?: string; ph?: string; dur?: number }> = [];
    cdp.on("Tracing.dataCollected", (ev) => {
      traceEvents.push(...(ev.value as Array<{ name?: string; ph?: string; dur?: number }>));
    });
    await cdp.send("Tracing.start", {
      categories: "devtools.timeline,disabled-by-default-devtools.timeline",
    });

    await page.mouse.move(195, 420);
    for (let i = 0; i < 40; i += 1) {
      await page.mouse.wheel(0, 260);
      await page.waitForTimeout(20);
    }
    for (let i = 0; i < 40; i += 1) {
      await page.mouse.wheel(0, -260);
      await page.waitForTimeout(20);
    }

    await new Promise<void>((resolve) => {
      cdp.once("Tracing.tracingComplete", () => {
        resolve();
      });
      void cdp.send("Tracing.end");
    });

    const stats = await page.evaluate(() => {
      const longTasks =
        (window as unknown as { __longTasks?: Array<{ duration: number }> }).__longTasks ?? [];
      const visibleBlurCount = Array.from(document.querySelectorAll<HTMLElement>("*")).filter(
        (el) => {
          const bf = getComputedStyle(el).backdropFilter;
          if (!bf || bf === "none") return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.bottom >= 0 && r.top <= window.innerHeight;
        },
      ).length;
      const idleWillChangeCount = Array.from(document.querySelectorAll<HTMLElement>("*")).filter(
        (el) => {
          const wc = getComputedStyle(el).willChange;
          return wc && wc !== "auto";
        },
      ).length;
      return {
        longTasksOver50: longTasks.filter((t) => t.duration > 50),
        visibleBlurCount,
        idleWillChangeCount,
      };
    });

    const traceLongTasks = traceEvents
      .filter((e) => e.name === "RunTask" && e.ph === "X" && (e.dur ?? 0) / 1000 > 50)
      .map((e) => Number(((e.dur ?? 0) / 1000).toFixed(2)));

    expect(stats.longTasksOver50).toEqual([]);
    expect(traceLongTasks).toEqual([]);
    expect(stats.visibleBlurCount).toBeLessThanOrEqual(3);
    expect(stats.idleWillChangeCount).toBeLessThanOrEqual(2);
  });

  test("caps backdrop-filter layers <= 3 across all routes and honors reduced-data / hidden pause", async ({
    page,
  }) => {
    await page.route("**/healthz", (route) =>
      route.fulfill({ json: { status: "ok" }, status: 200 }),
    );
    await page.route("**/api/stats", (route) => route.fulfill({ json: MOCK_STATS, status: 200 }));
    await page.route("**/api/log*", (route) =>
      route.fulfill({ json: makeLogRows(40), status: 200 }),
    );
    await page.route("**/api/examples", (route) =>
      route.fulfill({ json: { examples: [] }, status: 200 }),
    );

    await page.setViewportSize({ width: 390, height: 844 });
    for (const route of ["/", "/ask", "/log", "/settings", "/design", "/welcome"]) {
      await page.goto(route, { waitUntil: "networkidle" });
      const visibleBlurCount = await page.evaluate(
        () =>
          Array.from(document.querySelectorAll<HTMLElement>("*")).filter((el) => {
            const bf = getComputedStyle(el).backdropFilter;
            if (!bf || bf === "none") return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.bottom >= 0 && r.top <= window.innerHeight;
          }).length,
      );
      expect(visibleBlurCount).toBeLessThanOrEqual(3);
    }

    // Verify prefers-reduced-data / saveData drops FrameBudget to reduced-blur cap
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "connection", {
        configurable: true,
        value: {
          saveData: true,
          addEventListener: () => {},
          removeEventListener: () => {},
        },
      });
    });
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-reduced-data", "true");
    await expect(page.locator("html")).toHaveAttribute("data-quality-blur", "reduced");
    await expect(page.getByTestId("aurora-background")).toHaveAttribute(
      "data-pause-reason",
      "low-power",
    );
  });
});
