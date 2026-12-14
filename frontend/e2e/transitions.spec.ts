import { expect, test } from "@playwright/test";

test.describe("Step 23 transitions, deep links, and back/forward history", () => {
  test("KPI card and Log row open shared detail views with tint, deep link directly, and close on browser Back/Forward", async ({
    page,
  }) => {
    await page.route("**/api/stats", (r) =>
      r.fulfill({
        json: {
          n: 100,
          cost: 0.2,
          baseline: 1.8,
          baseline_cost_estimated: false,
          savings: 0.88,
          hit_rate: 0.85,
          hit_series: [0.4, 0.7, 0.85],
          p50: 4,
          p95: 220,
          accuracy: 0.95,
          split: { cache: 85, small: 10, large: 5 },
          wrong_cache_hits: 0,
          blocked: 4,
          cache_errors: 0,
          cum_cost: [0.05, 0.12, 0.2],
          cum_base: [0.6, 1.2, 1.8],
          latencies: [4, 5, 18, 220],
          guard: true,
        },
      }),
    );

    await page.route("**/api/log", (r) =>
      r.fulfill({
        json: [
          {
            question: "Compare Free vs Pro API rate limits",
            qid: "q-1",
            difficulty: "easy",
            ts: 1_760_000_000,
            response_id: "resp-vt-1",
            cache_entry_id: "entry-vt-1",
            tenant_id: "default",
            model: "cache",
            provider_model: null,
            finish_reason: "stop",
            p_hard: 0.1,
            answer: "Pro includes 10,000 calls/day.",
            correct: true,
            cost_usd: 0,
            baseline_cost_usd: 0.015,
            baseline_cost_estimated: false,
            tokens_estimated: false,
            latency_ms: 4,
            input_tokens: 12,
            output_tokens: 16,
            cache_hit: true,
            wrong_cache_hit: false,
            attempts: [],
            cache_similarity: 0.97,
            cache_reason: "semantic hit",
          },
        ],
      }),
    );

    // 1. Deep link straight to /?kpi=hit_rate opens teal-tinted modal
    await page.goto("/?kpi=hit_rate", { waitUntil: "networkidle" });
    const modal = page.getByTestId("kpi-detail-modal");
    await expect(modal).toBeVisible();
    await expect(modal).toHaveAttribute("data-tint", "teal");
    await expect(modal).toContainText("Semantic Cache Hit Rate");

    // Closing deep-linked modal clears ?kpi without breaking navigation
    await page.getByRole("button", { name: "Close KPI detail" }).click();
    await expect(modal).toBeHidden();
    expect(page.url()).not.toContain("kpi=");

    // 2. Clicking card -> push URL ?kpi=latency -> Back collapses -> Forward restores
    await page.getByTestId("kpi-card-latency").click();
    await expect(modal).toBeVisible();
    await expect(modal).toHaveAttribute("data-tint", "indigo");
    expect(page.url()).toContain("kpi=latency");

    await page.goBack();
    await expect(modal).toBeHidden();

    await page.goForward();
    await expect(modal).toBeVisible();
    await page.getByRole("button", { name: "Close KPI detail" }).click();

    // 3. Route transition to /ask and back to /
    await page.getByRole("link", { name: "Ask", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Ask" })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: /Spend less/i })).toBeVisible();

    // 4. Deep link to /log?row=resp-vt-1 opens teal LogDrawer directly + Esc/Back closes
    await page.goto("/log?row=resp-vt-1", { waitUntil: "networkidle" });
    const drawer = page.getByTestId("log-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("data-tint", "teal");
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();

    // 5. Reduced motion sets instant transition mode
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByTestId("log-trigger-resp-vt-1").click();
    await expect(drawer).toHaveAttribute("data-transition-mode", "instant");
    await page.goBack();
    await expect(drawer).toBeHidden();
  });
});
