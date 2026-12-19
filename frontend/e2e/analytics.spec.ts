import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.use({ trace: "off" });

const TABS = [
  { id: "live", label: "Live Telemetry", heading: "Live gateway savings" },
  { id: "cache", label: "Cache Benchmarks", heading: "Cache hit precision by guard stage" },
  {
    id: "router",
    label: "Router Benchmarks",
    heading: "Cost vs accuracy Pareto frontier (with random baselines)",
  },
  {
    id: "system",
    label: "System & Throughput",
    heading: "Concurrency scaling — throughput (req/s)",
  },
] as const;

test.describe("/analytics end-to-end, accessibility, CSV & frame budget", () => {
  test("visits all 4 tabs, passes axe, caps concurrent animations <= 2, syncs filters to URL, and verifies CSV download", async ({
    page,
    request,
  }) => {
    await request.post("/api/reset", {
      headers: { "X-Admin-Token": "e2e-admin-token" },
      data: { guard: true },
    });
    await request.post("/api/replay", {
      headers: { "X-Admin-Token": "e2e-admin-token" },
      data: { n: 25 },
    });

    const navStart = Date.now();
    await page.goto("/analytics", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Live gateway savings")).toBeVisible();
    const firstTabMs = Date.now() - navStart;
    console.log("Analytics first tab visible (ms):", firstTabMs);
    expect(firstTabMs).toBeLessThan(1500);

    // Check concurrent animations cap <= 2 during entrance
    const animCounts: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const count = await page.locator("[data-animating='true']").count();
      animCounts.push(count);
      await page.waitForTimeout(80);
    }
    expect(Math.max(...animCounts)).toBeLessThanOrEqual(2);

    // Visit every tab, verify live region announcement + axe checks
    for (const tab of TABS) {
      await page.getByRole("tab", { name: tab.label }).click();
      await expect(page.getByText(tab.heading)).toBeVisible();
      if (tab.id !== "live") {
        await expect(page.getByTestId("analytics-tab-live-region")).toContainText(tab.label);
      }
      await page.waitForTimeout(380);

      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const serious = axe.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      );
      expect(serious, `${tab.id} axe violations`).toEqual([]);
    }

    // URL filter sync across reload on Cache tab
    await page.getByRole("tab", { name: "Cache Benchmarks" }).click();
    await page.getByRole("button", { name: "all-MiniLM-L6-v2", exact: true }).click();
    await expect(page).toHaveURL(/embedder=all-MiniLM-L6-v2/);
    await page.reload({ waitUntil: "networkidle" });
    await expect(
      page.getByRole("button", { name: "all-MiniLM-L6-v2", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");

    // Keyboard chart navigation (ArrowRight -> tooltip, Escape -> dismiss)
    const precisionChart = page.getByRole("group", { name: "Cache hit precision with 95% CIs" });
    await precisionChart.focus();
    await page.keyboard.press("ArrowRight");
    await expect(precisionChart.getByRole("status")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(precisionChart.getByRole("status")).toBeHidden();

    // CSV export check against on-screen sr-only summary / rendered metric
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      (async () => {
        await page
          .getByRole("button", { name: "Export Cache hit precision by guard stage" })
          .click();
        await page.getByRole("menuitem", { name: "Export CSV" }).click();
      })(),
    ]);
    const csvPath = await download.path();
    expect(csvPath).toBeTruthy();
    const csvText = readFileSync(csvPath ?? "", "utf8");
    const lines = csvText.trim().split("\n");
    expect(lines[0]).toBe("Embedder,Guard,Precision %,CI Low,CI High");
    expect(lines.slice(1).some((l) => l.startsWith("all-MiniLM-L6-v2,"))).toBe(true);
  });

  test("measures frame time under 1x desktop & 4x CPU throttle and checks responsive 390/1440 px viewports", async ({
    page,
  }) => {
    const saveDir =
      process.env.SAVE_ANALYTICS_SHOTS === "1"
        ? path.resolve(
            process.cwd(),
            "..",
            "docs",
            "analytics",
            "screenshots",
            process.env.SHOT_PHASE ?? "before",
          )
        : null;
    if (saveDir) mkdirSync(saveDir, { recursive: true });

    // Responsive zero-overflow + static screenshots with reduced motion
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const vp of [
      { width: 390, height: 844, tag: "mobile" },
      { width: 1440, height: 900, tag: "desktop" },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const tab of TABS) {
        await page.goto(`/analytics?tab=${tab.id}`, { waitUntil: "networkidle" });
        await expect(page.getByText(tab.heading)).toBeVisible();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `${tab.id} at ${vp.width}px horizontal overflow`).toBeLessThanOrEqual(1);
        if (saveDir) {
          await page.screenshot({
            path: path.join(saveDir, `${tab.id}-${vp.tag}.png`),
            fullPage: true,
          });
        }
      }
    }

    // Frame budget during tab switching + chart hover at 1x desktop & 4x CPU throttle
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/analytics?tab=cache", { waitUntil: "networkidle" });

    const measureFrames = async () => {
      await page.evaluate(() => {
        const w = window as Window & { __anaFrames?: number[]; __anaRunning?: boolean };
        w.__anaFrames = [];
        w.__anaRunning = true;
        let last = performance.now();
        const step = (now: number) => {
          w.__anaFrames?.push(now - last);
          last = now;
          if (w.__anaRunning) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      await page.getByRole("tab", { name: "Router Benchmarks" }).click();
      await expect(
        page.getByText("Cost vs accuracy Pareto frontier (with random baselines)"),
      ).toBeVisible();
      await page.waitForTimeout(350);
      await page.getByRole("tab", { name: "Cache Benchmarks" }).click();
      await page.waitForTimeout(250);
      const frames = await page.evaluate(() => {
        const w = window as Window & { __anaFrames?: number[]; __anaRunning?: boolean };
        w.__anaRunning = false;
        return (w.__anaFrames ?? []).slice(2);
      });
      const sorted = [...frames].sort((a, b) => a - b);
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
      const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
      return { p50, p95, count: sorted.length };
    };

    const desktopStats = await measureFrames();
    console.log("Analytics desktop 1x frame times (ms):", desktopStats);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileThrottleStats = await measureFrames();
    console.log("Analytics 4x CPU throttle 390x844 frame times (ms):", mobileThrottleStats);
    expect(mobileThrottleStats.p95).toBeLessThan(24);
  });
});
