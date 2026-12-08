import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const MOCK_STATS = {
  n: 300,
  cost: 0.53,
  baseline: 5.23,
  baseline_cost_estimated: false,
  savings: 0.8986,
  hit_rate: 0.87,
  p50: 4,
  p95: 280,
  accuracy: 0.951,
  split: { cache: 261, small: 24, large: 15 },
  wrong_cache_hits: 0,
  blocked: 14,
  cache_errors: 0,
  cum_cost: [0.05, 0.21, 0.39, 0.53],
  cum_base: [1.1, 2.4, 3.8, 5.23],
  latencies: [3, 4, 8, 22, 180, 280, 1200],
  guard: true,
};

const MOCK_LOG = [
  {
    question: "What is the price of the Pro plan?",
    qid: "q1",
    difficulty: "easy",
    ts: 1700000001,
    response_id: "r-cache",
    cache_entry_id: "e1",
    tenant_id: "default",
    model: "cache",
    provider_model: null,
    finish_reason: "stop",
    answer: "Pro is $20/mo.",
    correct: true,
    cost_usd: 0,
    baseline_cost_usd: 0.004,
    baseline_cost_estimated: false,
    tokens_estimated: false,
    latency_ms: 4,
    input_tokens: 0,
    output_tokens: 20,
    cache_hit: true,
    wrong_cache_hit: false,
    attempts: [],
    cache_similarity: 0.96,
    cache_reason: "hit",
    cached_from: "Pro plan pricing?",
  },
  {
    question: "Recommend a plan for 15 users needing 150 GB and SSO.",
    qid: "q2",
    difficulty: "hard",
    ts: 1700000002,
    response_id: "r-guard",
    cache_entry_id: null,
    tenant_id: "default",
    model: "small",
    provider_model: "llama3.2:3b",
    finish_reason: "stop",
    answer: "Team fits 15 users with SSO.",
    correct: true,
    cost_usd: 0.0004,
    baseline_cost_usd: 0.004,
    baseline_cost_estimated: false,
    tokens_estimated: false,
    latency_ms: 210,
    input_tokens: 660,
    output_tokens: 25,
    cache_hit: false,
    wrong_cache_hit: false,
    attempts: [],
    p_hard: 0.14,
    cache_similarity: 0.91,
    cache_reason: "blocked by slot guard",
  },
];

const MOCK_EXAMPLES = [
  "What is the price of the Pro plan?",
  "Recommend a plan for 15 users needing 150 GB and SSO.",
];

async function installApiMocks(page: Page) {
  await page.route("**/healthz", (route) => route.fulfill({ json: { status: "ok" }, status: 200 }));
  await page.route("**/api/stats", (route) => route.fulfill({ json: MOCK_STATS, status: 200 }));
  await page.route("**/api/log", (route) => route.fulfill({ json: MOCK_LOG, status: 200 }));
  await page.route("**/api/examples", (route) =>
    route.fulfill({ json: MOCK_EXAMPLES, status: 200 }),
  );
}

const ROUTES = ["/", "/ask", "/log", "/settings", "/design", "/welcome"] as const;
const THEMES = ["calm", "hit-streak", "alert", "dawn"] as const;
const VIEWPORTS = [320, 360, 390, 768, 1024, 1440] as const;

test.describe("Accessibility & Responsive Audit", () => {
  for (const theme of THEMES) {
    test(`passes axe-core on every route in ${theme} theme`, async ({ page }) => {
      await page.addInitScript((pinnedTheme) => {
        window.localStorage.setItem("gateway.moodPref.v1", pinnedTheme);
      }, theme);
      await installApiMocks(page);

      for (const route of ROUTES) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(route, { waitUntil: "networkidle" });
        await page.waitForTimeout(250);
        await expect(page.locator("html")).toHaveAttribute("data-mood-theme", theme);

        const results = await new AxeBuilder({ page }).analyze();
        const serious = results.violations.filter(
          (v) => v.impact === "serious" || v.impact === "critical",
        );
        expect(
          serious,
          `Serious/critical axe violations on ${route} (${theme}): ${JSON.stringify(serious, null, 2)}`,
        ).toEqual([]);
        expect(
          results.violations,
          `Axe violations on ${route} (${theme}): ${JSON.stringify(results.violations, null, 2)}`,
        ).toEqual([]);
      }
    });
  }

  test("has no horizontal overflow and enforces >= 44px touch targets across 320–1440px", async ({
    page,
  }) => {
    await installApiMocks(page);

    for (const route of ROUTES) {
      for (const width of VIEWPORTS) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(route, { waitUntil: "networkidle" });
        await page.waitForTimeout(200);

        const audit = await page.evaluate(() => {
          const overflow = document.documentElement.scrollWidth > window.innerWidth;
          const smallTargets: Array<{ tag: string; label: string; w: number; h: number }> = [];
          const selector =
            'a, button, input, select, textarea, summary, [role="button"], [role="switch"], [role="tab"]';

          for (const el of document.querySelectorAll<HTMLElement>(selector)) {
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            const style = getComputedStyle(el);
            if (style.visibility === "hidden" || style.display === "none") continue;
            if (el.textContent.trim() === "Skip to main content") continue;

            if (rect.height < 44 || rect.width < 44) {
              smallTargets.push({
                tag: el.tagName,
                label: (el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 32),
                w: Math.round(rect.width),
                h: Math.round(rect.height),
              });
            }
          }

          return {
            overflow,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            smallTargets,
          };
        });

        expect(
          audit.overflow,
          `Horizontal overflow on ${route} @ ${String(width)}px: scrollWidth=${String(audit.scrollWidth)} > innerWidth=${String(audit.innerWidth)}`,
        ).toBe(false);
        expect(
          audit.smallTargets,
          `Touch targets < 44px on ${route} @ ${String(width)}px: ${JSON.stringify(audit.smallTargets)}`,
        ).toEqual([]);
      }
    }
  });

  test("traps keyboard focus inside dialogs, closes on Esc, and restores focus", async ({
    page,
  }) => {
    await installApiMocks(page);

    // 1. ConfirmDialog focus trap & Esc restore on /settings
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/settings", { waitUntil: "networkidle" });
    const resetTrigger = page.getByRole("button", { name: "Reset" });
    await resetTrigger.click();

    const alertDialog = page.getByRole("alertdialog");
    await expect(alertDialog).toBeVisible();

    // Tab forward through all dialog buttons and wrap back into dialog
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Tab");
      const inside = await page.evaluate(() =>
        Boolean(document.activeElement?.closest('[role="alertdialog"]')),
      );
      expect(inside).toBe(true);
    }

    await page.keyboard.press("Escape");
    await expect(alertDialog).toBeHidden();
    await expect(resetTrigger).toBeFocused();

    // 2. LogDrawer focus trap & Esc restore on /log
    await page.goto("/log", { waitUntil: "networkidle" });
    const rowBtn = page.getByRole("button", { name: "What is the price of the Pro plan?" });
    await rowBtn.click();

    const drawer = page.getByRole("dialog", { name: "Request detail" });
    await expect(drawer).toBeVisible();

    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press("Tab");
      const inside = await page.evaluate(() =>
        Boolean(document.activeElement?.closest('[role="dialog"]')),
      );
      expect(inside).toBe(true);
    }

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(rowBtn).toBeFocused();
  });
});
