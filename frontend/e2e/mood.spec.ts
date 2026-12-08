import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const CALM_STATS = {
  n: 100,
  cost: 0.72,
  baseline: 2.0,
  baseline_cost_estimated: false,
  savings: 0.64,
  hit_rate: 0.48,
  p50: 18,
  p95: 320,
  accuracy: 0.93,
  split: { cache: 48, small: 38, large: 14 },
  wrong_cache_hits: 0,
  blocked: 2,
  cache_errors: 0,
  cum_cost: [0.3, 0.72],
  cum_base: [1.0, 2.0],
  latencies: [4, 140, 320],
  guard: true,
};

const HIT_STREAK_STATS = {
  ...CALM_STATS,
  n: 300,
  hit_rate: 0.88,
  split: { cache: 264, small: 24, large: 12 },
  blocked: 4,
};

const ALERT_STATS = {
  ...CALM_STATS,
  n: 300,
  hit_rate: 0.72,
  blocked: 32,
  cache_errors: 3,
};

test.describe("Reactive Mood System", () => {
  test("shifts automatically from live stats, registers @property transitions, and lets user pin Dawn / system / time-of-day in Settings", async ({
    page,
  }) => {
    let phase: "calm" | "hit-streak" | "alert" = "calm";

    await page.route("**/healthz", (route) =>
      route.fulfill({ json: { status: "ok" }, status: 200 }),
    );
    await page.route("**/api/stats", (route) => {
      const payload =
        phase === "hit-streak" ? HIT_STREAK_STATS : phase === "alert" ? ALERT_STATS : CALM_STATS;
      return route.fulfill({ json: payload, status: 200 });
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });

    // Initial moderate stats -> Calm (violet)
    await expect(page.locator("html")).toHaveAttribute("data-mood-theme", "calm");

    // Verify 700ms @property transition is wired on :root
    const rootTransition = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return {
        duration: style.getPropertyValue("--duration-mood").trim(),
        transitionProperty: style.transitionProperty,
        transitionDuration: style.transitionDuration,
      };
    });
    expect(["700ms", ".7s", "0.7s"]).toContain(rootTransition.duration);
    expect(rootTransition.transitionDuration).toMatch(/0?\.7s/);

    // Spike cache hit rate -> auto shifts to Hit streak (teal)
    phase = "hit-streak";
    await expect(page.locator("html")).toHaveAttribute("data-mood-theme", "hit-streak", {
      timeout: 5000,
    });

    // Spike errors/blocks -> auto shifts to Alert (warm amber-magenta)
    phase = "alert";
    await expect(page.locator("html")).toHaveAttribute("data-mood-theme", "alert", {
      timeout: 5000,
    });

    // Navigate to Settings and pin Dawn (light peach-lavender)
    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByTestId("mood-settings-card").scrollIntoViewIfNeeded();

    await page.getByTestId("mood-swatch-dawn").click();
    await expect(page.locator("html")).toHaveAttribute("data-mood-theme", "dawn");
    await expect(page.getByTestId("active-mood-badge")).toContainText("Dawn · pinned");

    // Confirm aurora & chart tokens transition smoothly over 700ms to Dawn palette (#fdf4ee = rgb(253, 244, 238))
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            getComputedStyle(document.documentElement)
              .getPropertyValue("--aurora-uniform-base")
              .trim()
              .toLowerCase(),
          ),
        { timeout: 2000 },
      )
      .toMatch(/^(#fdf4ee|rgb\(253,\s*244,\s*238\))$/);

    // Wait for all 700ms @property transitions on text/surfaces to finish before Axe contrast audit
    await page.waitForTimeout(750);
    const dawnAxe = await new AxeBuilder({ page }).analyze();
    expect(dawnAxe.violations).toEqual([]);

    // Navigate back to Overview while Dawn is pinned: Dawn remains active + readable
    await page.getByRole("link", { name: "Overview" }).click();
    await expect(page.getByTestId("hero-saved")).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute("data-vt-kind");
    await expect(page.locator("html")).toHaveAttribute("data-mood-theme", "dawn");
    const overviewDawnAxe = await new AxeBuilder({ page }).analyze();
    expect(overviewDawnAxe.violations).toEqual([]);

    // Verify System light/dark & Time-of-day controls in Settings
    await page.getByRole("link", { name: "Settings" }).click();
    await page.emulateMedia({ colorScheme: "dark" });
    await page.getByRole("button", { name: "System light / dark" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-mood-theme", "calm");

    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).toHaveAttribute("data-mood-theme", "dawn");

    await page.getByRole("button", { name: "Time of day" }).click();
    await expect(page.getByTestId("active-mood-badge")).toContainText("time-of-day");
  });
});
