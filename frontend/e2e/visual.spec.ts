import { expect, test } from "@playwright/test";

const MOCK_STATS = {
  n: 300,
  cost: 0.53,
  baseline: 5.23,
  baseline_cost_estimated: false,
  savings: 0.8986,
  hit_rate: 0.87,
  hit_series: [0.34, 0.52, 0.71, 0.84, 0.87],
  p50: 4,
  p95: 280,
  accuracy: 0.951,
  split: { cache: 261, small: 24, large: 15 },
  wrong_cache_hits: 0,
  blocked: 14,
  cache_errors: 0,
  cum_cost: [0.05, 0.14, 0.25, 0.39, 0.53],
  cum_base: [0.95, 2.05, 3.12, 4.18, 5.23],
  latencies: [3, 4, 4, 5, 18, 120, 280],
  guard: true,
};

const MOCK_LOG = [
  {
    question: "How many API calls per day on Pro?",
    qid: "q-pro-1",
    difficulty: "easy",
    ts: 1_760_000_000,
    response_id: "snap-resp-1",
    cache_entry_id: "snap-entry-1",
    tenant_id: "default",
    model: "cache",
    provider_model: null,
    finish_reason: "stop",
    p_hard: 0.08,
    answer: "Pro includes 10,000 API calls per day.",
    correct: true,
    cost_usd: 0,
    baseline_cost_usd: 0.015,
    baseline_cost_estimated: false,
    tokens_estimated: false,
    latency_ms: 4,
    input_tokens: 12,
    output_tokens: 18,
    cache_hit: true,
    wrong_cache_hit: false,
    attempts: [],
    cache_similarity: 0.96,
    cache_reason: "semantic hit",
  },
  {
    question: "How many API calls per day on Team?",
    qid: "q-team-1",
    difficulty: "medium",
    ts: 1_760_000_010,
    response_id: "snap-resp-2",
    cache_entry_id: "snap-entry-2",
    tenant_id: "default",
    model: "large",
    provider_model: "sim-large",
    finish_reason: "stop",
    p_hard: 0.68,
    answer: "Team includes 100,000 API calls per day.",
    correct: true,
    cost_usd: 0.015,
    baseline_cost_usd: 0.015,
    baseline_cost_estimated: false,
    tokens_estimated: false,
    latency_ms: 280,
    input_tokens: 12,
    output_tokens: 20,
    cache_hit: false,
    wrong_cache_hit: false,
    attempts: [{ tier: "large", ok: true }],
    cache_similarity: 0.94,
    cache_reason: "blocked by slot guard",
  },
];

const ROUTES = [
  { path: "/", name: "overview" },
  { path: "/ask", name: "ask" },
  { path: "/log", name: "log" },
  { path: "/settings", name: "settings" },
] as const;

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
] as const;

test.describe("Visual snapshots per route", () => {
  for (const vp of VIEWPORTS) {
    for (const route of ROUTES) {
      test(`${route.name} at ${vp.name} (${String(vp.width)}x${String(vp.height)})`, async ({
        page,
      }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.addInitScript(() => {
          const OrigDate = Date;
          const fixedHours = 15;
          class SnapshotDate extends OrigDate {
            override getHours(): number {
              return fixedHours;
            }
          }
          globalThis.Date = SnapshotDate as unknown as DateConstructor;
        });

        await page.route("**/api/stats", (r) => r.fulfill({ json: MOCK_STATS }));
        await page.route("**/api/log", (r) => r.fulfill({ json: MOCK_LOG }));
        await page.route("**/api/examples", (r) =>
          r.fulfill({
            json: ["How many API calls per day on Pro?", "Compare Free vs Team limits"],
          }),
        );
        await page.route("**/healthz", (r) => r.fulfill({ json: { status: "ok" } }));

        await page.goto(route.path, { waitUntil: "networkidle" });
        await expect(page).toHaveScreenshot(`${route.name}-${vp.name}.png`, {
          animations: "disabled",
          maxDiffPixelRatio: 0.03,
        });
      });
    }
  }
});
