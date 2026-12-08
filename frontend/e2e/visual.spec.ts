import { expect, type Page, test } from "@playwright/test";

const SNAPSHOT_STATS = {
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

const SNAPSHOT_LOG = [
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
    question: "What is the price of the Team plan?",
    qid: "q2",
    difficulty: "easy",
    ts: 1700000002,
    response_id: "r-guard",
    cache_entry_id: null,
    tenant_id: "default",
    model: "small",
    provider_model: "llama3.2:3b",
    finish_reason: "stop",
    answer: "Team is $35/mo per user.",
    correct: true,
    cost_usd: 0.0004,
    baseline_cost_usd: 0.004,
    baseline_cost_estimated: false,
    tokens_estimated: false,
    latency_ms: 210,
    input_tokens: 660,
    output_tokens: 22,
    cache_hit: false,
    wrong_cache_hit: false,
    attempts: [],
    p_hard: 0.14,
    cache_similarity: 0.91,
    cache_reason: "blocked by slot guard",
  },
];

const SNAPSHOT_EXAMPLES = [
  "What is the price of the Pro plan?",
  "How many API calls per day on Pro?",
];

async function installDeterministicMocks(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/healthz", (route) => route.fulfill({ json: { status: "ok" }, status: 200 }));
  await page.route("**/api/stats", (route) => route.fulfill({ json: SNAPSHOT_STATS, status: 200 }));
  await page.route("**/api/log", (route) => route.fulfill({ json: SNAPSHOT_LOG, status: 200 }));
  await page.route("**/api/examples", (route) =>
    route.fulfill({ json: SNAPSHOT_EXAMPLES, status: 200 }),
  );
}

const ROUTES: Array<{ path: string; slug: string }> = [
  { path: "/", slug: "overview" },
  { path: "/ask", slug: "ask" },
  { path: "/log", slug: "log" },
  { path: "/settings", slug: "settings" },
  { path: "/design", slug: "design" },
  { path: "/welcome", slug: "welcome" },
];

const WIDTHS: Array<{ label: string; width: number; height: number }> = [
  { label: "mobile", width: 390, height: 844 },
  { label: "desktop", width: 1440, height: 900 },
];

test.describe("Visual snapshots (mobile & desktop)", () => {
  for (const route of ROUTES) {
    for (const vp of WIDTHS) {
      test(`${route.slug} @ ${vp.label} (${String(vp.width)}x${String(vp.height)})`, async ({
        page,
      }) => {
        await installDeterministicMocks(page);
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(route.path, { waitUntil: "networkidle" });
        await page.waitForTimeout(250);

        const masks = [
          page.locator('[data-testid="gateway-orb"]'),
          page.locator('[data-testid="welcome-cursor-orb"]'),
          page.locator("header > span").first(),
        ];

        await expect(page).toHaveScreenshot(`${route.slug}-${vp.label}.png`, {
          animations: "disabled",
          mask: masks,
        });
      });
    }
  }
});
