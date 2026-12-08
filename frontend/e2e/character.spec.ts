import { expect, test } from "@playwright/test";

test.describe("Brand illustrations, aurora shimmer, milestones & start-up sequence", () => {
  test("renders original SVG illustrations for empty dashboard, empty log, offline, server error, and unauthorised", async ({
    page,
  }) => {
    await page.route("**/healthz", (route) =>
      route.fulfill({ json: { status: "ok" }, status: 200 }),
    );
    await page.route("**/api/stats", (route) => route.fulfill({ json: { n: 0 }, status: 200 }));
    await page.route("**/api/log*", (route) => route.fulfill({ json: [], status: 200 }));

    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.locator('[data-illustration="empty-dashboard"]')).toBeVisible();

    await page.goto("/log", { waitUntil: "networkidle" });
    await expect(page.locator('[data-illustration="empty-log"]')).toBeVisible();

    // Unauthorised (401)
    await page.route("**/api/stats", (route) =>
      route.fulfill({ json: { error: "Missing API key" }, status: 401 }),
    );
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.locator('[data-illustration="unauthorised"]')).toBeVisible();

    // Server error (503)
    await page.route("**/api/stats", (route) =>
      route.fulfill({ json: { error: "Upstream unavailable" }, status: 503 }),
    );
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.locator('[data-illustration="server-error"]')).toBeVisible();

    // Offline / aborted network request
    await page.route("**/api/stats", (route) => route.abort("internetdisconnected"));
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.locator('[data-illustration="offline"]')).toBeVisible();
  });

  test("shows animated loading BrandMark + aurora skeleton shimmer, skippable <1.2s startup, and 60ms card stagger", async ({
    page,
  }) => {
    let releaseStats!: () => void;
    const statsGate = new Promise<void>((resolve) => {
      releaseStats = resolve;
    });

    await page.route("**/healthz", (route) =>
      route.fulfill({ json: { status: "ok" }, status: 200 }),
    );
    await page.route("**/api/stats", async (route) => {
      await statsGate;
      await route.fulfill({ json: { n: 0 }, status: 200 });
    });

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.locator("html")).toHaveAttribute("data-startup", "running");
    const staggerToken = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--duration-stagger").trim(),
    );
    expect(staggerToken).toBe("60ms");

    // Non-blocking UI + aurora shimmer & animated BrandMark during loading
    const skel = page.getByTestId("overview-skeleton");
    await expect(skel).toBeVisible();
    await expect(skel.locator('[data-loading="true"]')).toHaveCount(1);
    await expect(skel.locator('[data-shimmer="aurora"]').first()).toBeVisible();

    // Skip intro immediately settles startup sequence
    await page.getByTestId("skip-startup").click();
    await expect(page.locator("html")).toHaveAttribute("data-startup", "skipped");
    releaseStats();
  });

  test("triggers hero glow burst & toast once when crossing milestone, and never under reduced motion", async ({
    page,
  }) => {
    let poll = 0;
    await page.route("**/healthz", (route) =>
      route.fulfill({ json: { status: "ok" }, status: 200 }),
    );
    await page.route("**/api/stats", (route) => {
      poll += 1;
      if (poll === 1) {
        return route.fulfill({
          json: {
            n: 40,
            cost: 0.4,
            baseline: 1.1,
            baseline_cost_estimated: false,
            savings: 0.636,
            hit_rate: 0.72,
            p50: 8,
            p95: 220,
            accuracy: 0.94,
            split: { cache: 28, small: 8, large: 4 },
            wrong_cache_hits: 0,
            blocked: 2,
            cache_errors: 0,
            cum_cost: [0.2, 0.4],
            cum_base: [0.5, 1.1],
            latencies: [4, 220],
            guard: true,
          },
          status: 200,
        });
      }
      return route.fulfill({
        json: {
          n: 120,
          cost: 0.5,
          baseline: 2.8,
          baseline_cost_estimated: false,
          savings: 0.821,
          hit_rate: 0.85,
          p50: 4,
          p95: 210,
          accuracy: 0.95,
          split: { cache: 102, small: 12, large: 6 },
          wrong_cache_hits: 0,
          blocked: 5,
          cache_errors: 0,
          cum_cost: [0.2, 0.5],
          cum_base: [1.1, 2.8],
          latencies: [4, 210],
          guard: true,
        },
        status: 200,
      });
    });

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("hero-saved")).toContainText("$0.70");

    // 2s poll crosses $1 and 80% hit rate
    await expect(page.getByTestId("hero-milestone-burst")).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId("milestone-toast")).toContainText("Milestone:");

    // Under reduced motion, milestones never trigger glow burst or toast
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => {
      localStorage.clear();
    });
    poll = 0;
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("hero-saved")).toContainText("$0.70");
    await expect(page.getByTestId("hero-saved")).toContainText("$2.30", { timeout: 5000 });
    await expect(page.getByTestId("hero-milestone-burst")).toHaveCount(0);
    await expect(page.getByTestId("milestone-toast")).toHaveCount(0);
  });
});
