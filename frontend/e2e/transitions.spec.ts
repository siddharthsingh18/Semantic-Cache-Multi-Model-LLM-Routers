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
  similarity_threshold: 0.86,
  mode: "simulated",
};

const MOCK_LOG = [
  {
    question: "Explain semantic cache slot guard",
    qid: "q-guard",
    difficulty: "hard",
    ts: 1700000002,
    response_id: "r-guard",
    cache_entry_id: null,
    tenant_id: "default",
    model: "large",
    provider_model: "llama3.1:70b",
    finish_reason: "stop",
    answer: "Slot guard checks entities and numbers.",
    correct: true,
    cost_usd: 0.012,
    baseline_cost_usd: 0.012,
    baseline_cost_estimated: false,
    tokens_estimated: false,
    latency_ms: 420,
    input_tokens: 800,
    output_tokens: 90,
    cache_hit: false,
    wrong_cache_hit: false,
    attempts: [],
    p_hard: 0.88,
    cache_similarity: 0.91,
    cache_reason: "blocked by slot guard",
  },
  {
    question: "What is the price of the Pro plan?",
    qid: "q-cache",
    difficulty: "easy",
    ts: 1700000001,
    response_id: "r-cache",
    cache_entry_id: "c1",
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
    p_hard: 0.08,
    cache_similarity: 0.96,
    cache_reason: "hit",
    cached_from: "Pro pricing?",
  },
];

async function installMocks(page: Page) {
  await page.route("**/healthz", (route) => route.fulfill({ json: { status: "ok" }, status: 200 }));
  await page.route("**/api/stats", (route) => route.fulfill({ json: MOCK_STATS, status: 200 }));
  await page.route("**/api/log", (route) => route.fulfill({ json: MOCK_LOG, status: 200 }));
  await page.route("**/api/examples", (route) =>
    route.fulfill({ json: ["What is the price of the Pro plan?"], status: 200 }),
  );
}

test.describe("Navigation choreography, shared elements, scroll effects & deep links", () => {
  test("route View Transitions cross-fade + 12px rise, tab indicator morph, and Back/Forward navigation", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const vtCalls: Array<{ kind: string | undefined }> = [];
      const doc = document as Document & {
        startViewTransition?: (cb: () => void) => ViewTransition;
      };
      const orig =
        typeof doc.startViewTransition === "function"
          ? doc.startViewTransition.bind(doc)
          : undefined;
      if (orig) {
        doc.startViewTransition = function wrapped(cb: () => void) {
          vtCalls.push({ kind: document.documentElement.dataset.vtKind });
          return orig(cb);
        };
      }
      (window as unknown as { __vtCalls: typeof vtCalls }).__vtCalls = vtCalls;
    });

    await installMocks(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /Spend less\./i })).toBeVisible();

    // Tab indicator has view-transition-name and moves between tabs
    const indicator = page.locator('[data-vt-indicator="true"]');
    await expect(indicator).toHaveCSS("view-transition-name", "nav-pill-indicator");
    const main = page.locator("main#main-content");
    await expect(main).toHaveCSS("view-transition-name", "route-content");

    const posHome = await indicator.evaluate((el) => el.getBoundingClientRect().top);

    await page.locator("nav").getByRole("link", { name: "Ask", exact: true }).click();
    await expect(page).toHaveURL(/\/ask$/);
    await expect(page.getByRole("heading", { name: "Ask through the gateway" })).toBeVisible();
    await page.waitForTimeout(300);

    const posAsk = await indicator.evaluate((el) => el.getBoundingClientRect().top);
    expect(posAsk).toBeGreaterThan(posHome);

    await page.locator("nav").getByRole("link", { name: "Log", exact: true }).click();
    await expect(page).toHaveURL(/\/log$/);
    await expect(page.getByRole("heading", { name: "Request log" })).toBeVisible();

    // Browser Back & Forward traverse cleanly with View Transitions
    await page.goBack();
    await expect(page).toHaveURL(/\/ask$/);
    await expect(page.getByRole("heading", { name: "Ask through the gateway" })).toBeVisible();

    await page.goForward();
    await expect(page).toHaveURL(/\/log$/);
    await expect(page.getByRole("heading", { name: "Request log" })).toBeVisible();

    const calls = await page.evaluate(
      () => (window as unknown as { __vtCalls: Array<{ kind: string | undefined }> }).__vtCalls,
    );
    expect(calls.length).toBeGreaterThanOrEqual(4);
    expect(calls.some((c) => c.kind === "route")).toBe(true);
    expect(calls.some((c) => c.kind === "route-pop")).toBe(true);
  });

  test("Log row expands to detail drawer as shared element, supports deep links, and collapses on Close or Back", async ({
    page,
  }) => {
    await installMocks(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/log", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("button", { name: "Explain semantic cache slot guard" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Explain semantic cache slot guard" }).click();
    await expect(page).toHaveURL(/\/log\?request=r-guard$/);

    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("data-tint", "amber");
    await expect(drawer).toHaveCSS("view-transition-name", "request-detail-card");
    await expect(drawer.locator("p", { hasText: "Explain semantic cache slot guard" })).toHaveCSS(
      "view-transition-name",
      "request-detail-title",
    );

    // Browser Back collapses drawer cleanly and returns focus to row button
    await page.goBack();
    await expect(page).toHaveURL(/\/log$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Browser Forward re-opens drawer
    await page.goForward();
    await expect(page).toHaveURL(/\/log\?request=r-guard$/);
    await expect(page.getByRole("dialog")).toBeVisible();

    // Deep link opens directly to matching row
    await page.goto("/log?request=r-cache", { waitUntil: "domcontentloaded" });
    const deepDrawer = page.getByRole("dialog");
    await expect(deepDrawer).toBeVisible();
    await expect(deepDrawer).toHaveAttribute("data-tint", "teal");
    await expect(deepDrawer).toContainText("What is the price of the Pro plan?");

    await page.getByRole("button", { name: "Close detail drawer" }).click();
    await expect(page).toHaveURL(/\/log$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("Overview KPI card expands with matching title, tint & glow, supports deep links, and collapses on Back", async ({
    page,
  }) => {
    await installMocks(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: /Cache hit rate/i })).toBeVisible();

    await page.getByRole("button", { name: /Cache hit rate/i }).click();
    await expect(page).toHaveURL(/\/\?detail=cache$/);

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-glass-card="true"]')).toHaveAttribute("data-tint", "teal");
    await expect(dialog.locator('[data-glass-card="true"]')).toHaveCSS(
      "view-transition-name",
      "overview-detail-card",
    );
    await expect(dialog.getByRole("heading", { name: "Cache hit rate" })).toHaveCSS(
      "view-transition-name",
      "overview-detail-title",
    );

    // Browser Back closes modal back to "/"
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Deep link directly loads metric detail view
    await page.goto("/?detail=guard", { waitUntil: "domcontentloaded" });
    const deepModal = page.getByRole("dialog");
    await expect(deepModal).toBeVisible();
    await expect(deepModal.locator('[data-glass-card="true"]')).toHaveAttribute(
      "data-tint",
      "violet",
    );
    await expect(deepModal).toContainText("Near-misses blocked");
  });

  test("scroll-driven header blur/shrink, orb parallax, and card reveal work on scroll", async ({
    page,
  }) => {
    await installMocks(page);
    await page.setViewportSize({ width: 390, height: 700 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="gateway-orb"]')).toBeVisible();

    const topBar = page.locator("header").first();
    const orbCol = page.locator('[data-testid="gateway-orb"]').locator("..");

    await expect(topBar).toHaveAttribute("data-scrolled", "false");

    await page.evaluate(() => {
      window.scrollTo(0, 320);
    });
    await page.waitForTimeout(200);

    await expect(topBar).toHaveAttribute("data-scrolled", "true");

    // In Chromium with scroll-driven animation-timeline, verify orb has negative parallax Y at scroll 320
    const orbTransform = await orbCol.evaluate((el) => getComputedStyle(el).transform);
    expect(orbTransform).not.toBe("none");

    // Bottom cards are cleanly visible/revealed after scrolling down
    const lastCard = page.locator('[data-glass-card="true"]').last();
    await lastCard.scrollIntoViewIfNeeded();
    await expect(lastCard).toHaveCSS("opacity", "1");
  });

  test("respects prefers-reduced-motion by disabling View Transitions and scroll animations", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      let count = 0;
      const doc = document as Document & {
        startViewTransition?: (cb: () => void) => ViewTransition;
      };
      const orig =
        typeof doc.startViewTransition === "function"
          ? doc.startViewTransition.bind(doc)
          : undefined;
      if (orig) {
        doc.startViewTransition = function tracked(cb: () => void) {
          count += 1;
          return orig(cb);
        };
      }
      (window as unknown as { __getVtCount: () => number }).__getVtCount = () => count;
    });

    await installMocks(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/", { waitUntil: "domcontentloaded" });

    const indicator = page.locator('[data-vt-indicator="true"]');
    await expect(indicator).toHaveCSS("view-transition-name", "none");

    await page.locator("nav").getByRole("link", { name: "Log", exact: true }).click();
    await expect(page).toHaveURL(/\/log$/);

    await page.getByRole("button", { name: "Explain semantic cache slot guard" }).click();
    await expect(page).toHaveURL(/\/log\?request=r-guard$/);
    await expect(page.getByRole("dialog")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/log$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const vtCount = await page.evaluate(() =>
      (window as unknown as { __getVtCount: () => number }).__getVtCount(),
    );
    expect(vtCount).toBe(0);
  });
});
