import { expect, type Page, test } from "@playwright/test";

const VIEWPORTS = [
  { name: "390x844", width: 390, height: 844 },
  { name: "360x640", width: 360, height: 640 },
] as const;

const CALM_STATS = {
  n: 200,
  cost: 0.9,
  baseline: 2.4,
  baseline_cost_estimated: false,
  savings: 0.625,
  hit_rate: 0.52,
  p50: 14,
  p95: 290,
  accuracy: 0.94,
  split: { cache: 104, small: 66, large: 30 },
  wrong_cache_hits: 0,
  blocked: 2,
  cache_errors: 0,
  cum_cost: [0.2, 0.5, 0.9],
  cum_base: [0.8, 1.6, 2.4],
  latencies: [4, 18, 120, 290],
  guard: true,
};

const HIT_STREAK_STATS = {
  ...CALM_STATS,
  n: 420,
  hit_rate: 0.9,
  split: { cache: 378, small: 30, large: 12 },
};

const LOG_PAYLOAD = [
  {
    question: "Explain semantic cache invalidation",
    qid: "q-mob-1",
    difficulty: "easy",
    ts: 1755864000,
    response_id: "resp-mob-1",
    cache_entry_id: "ce-mob-1",
    tenant_id: "default",
    model: "cache",
    provider_model: "all-MiniLM-L6-v2",
    finish_reason: "stop",
    answer: "Semantic cache evicts entries on namespace version bump or TTL expiration.",
    correct: true,
    cost_usd: 0.0,
    baseline_cost_usd: 0.012,
    baseline_cost_estimated: false,
    tokens_estimated: false,
    latency_ms: 4,
    input_tokens: 18,
    output_tokens: 24,
    cache_hit: true,
    wrong_cache_hit: false,
    attempts: [],
    cache_similarity: 0.97,
    cache_reason: "exact-intent-match",
    p_hard: 0.12,
  },
  {
    question: "Compare Redis vector index vs FAISS",
    qid: "q-mob-2",
    difficulty: "hard",
    ts: 1755864060,
    response_id: "resp-mob-2",
    cache_entry_id: null,
    tenant_id: "default",
    model: "large",
    provider_model: "gpt-4o",
    finish_reason: "stop",
    answer: "Redis provides distributed persistence; FAISS excels in in-memory ANN batching.",
    correct: true,
    cost_usd: 0.012,
    baseline_cost_usd: 0.012,
    baseline_cost_estimated: false,
    tokens_estimated: false,
    latency_ms: 410,
    input_tokens: 22,
    output_tokens: 38,
    cache_hit: false,
    wrong_cache_hit: false,
    attempts: [],
    cache_similarity: 0.41,
    cache_reason: "below_threshold",
    p_hard: 0.84,
  },
];

async function waitForStableBox(locator: ReturnType<Page["locator"]>) {
  let prevY = -1;
  for (let i = 0; i < 20; i += 1) {
    const box = await locator.boundingBox();
    if (box && Math.abs(box.y - prevY) < 0.75 && i > 0) {
      return box;
    }
    prevY = box?.y ?? -1;
    await locator.page().waitForTimeout(45);
  }
  return await locator.boundingBox();
}

async function dragPointer(
  page: Page,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  steps = 8,
) {
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    await page.mouse.move(startX + (endX - startX) * t, startY + (endY - startY) * t);
  }
  await page.mouse.up();
}

for (const vp of VIEWPORTS) {
  test.describe(`Mobile gestures, bottom sheet & layout (${vp.name})`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true });

    test(`bottom sheets, tab swipe, pull-to-refresh, touch-action, and zero overflow on ${vp.name}`, async ({
      page,
    }) => {
      let statsRequests = 0;

      await page.route("**/healthz", (route) =>
        route.fulfill({ json: { status: "ok" }, status: 200 }),
      );
      await page.route("**/api/stats", (route) => {
        statsRequests += 1;
        return route.fulfill({ json: CALM_STATS, status: 200 });
      });
      await page.route("**/api/log*", (route) => route.fulfill({ json: LOG_PAYLOAD, status: 200 }));
      await page.route("**/api/examples", (route) =>
        route.fulfill({ json: { examples: [] }, status: 200 }),
      );

      await page.goto("/", { waitUntil: "networkidle" });
      await expect(page.getByTestId("hero-saved")).toBeVisible();

      // Zero horizontal overflow on Overview
      const initialOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      );
      expect(initialOverflow).toBe(true);

      // Verify overscroll-behavior: contain on body (prevents scroll chaining)
      const bodyOverscroll = await page.evaluate(
        () => getComputedStyle(document.body).overscrollBehaviorY,
      );
      expect(bodyOverscroll).toBe("contain");

      // 1) Tap KPI tile -> opens as BottomSheet with snap points & focus trap
      const requestsCard = page.getByRole("button", { name: /^Requests\b/ });
      await requestsCard.click();
      const overviewSheet = page.getByTestId("overview-bottom-sheet");
      await expect(overviewSheet).toBeVisible();
      await expect(overviewSheet).toHaveAttribute("data-snap", "half");

      // Check drag handle slider role & touch-action: none vs pan-y on body
      const dragZone = overviewSheet.getByTestId("sheet-drag-zone");
      const dragHandle = overviewSheet.getByTestId("sheet-drag-handle");
      await expect(dragHandle).toHaveAttribute("role", "slider");

      const sheetTouchActions = await overviewSheet.evaluate((el) => {
        const handle = el.querySelector('[data-testid="sheet-drag-zone"]');
        const body = el.querySelector('[class*="body"]');
        return {
          handleTouchAction: handle ? getComputedStyle(handle).touchAction : "",
          bodyTouchAction: body ? getComputedStyle(body).touchAction : "",
          bodyOverscroll: body ? getComputedStyle(body).overscrollBehaviorY : "",
        };
      });
      expect(sheetTouchActions.handleTouchAction).toBe("none");
      expect(sheetTouchActions.bodyTouchAction).toContain("pan-y");
      expect(sheetTouchActions.bodyOverscroll).toBe("contain");

      // Fling/drag upward -> snaps to "full"
      const zoneBox = await waitForStableBox(dragZone);
      expect(zoneBox).not.toBeNull();
      if (zoneBox) {
        await dragPointer(
          page,
          zoneBox.x + zoneBox.width / 2,
          zoneBox.y + zoneBox.height / 2,
          zoneBox.x + zoneBox.width / 2,
          40,
          6,
        );
      }
      await expect(overviewSheet).toHaveAttribute("data-snap", "full");

      // Verify focus trap keeps Tab inside the BottomSheet
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      const focusInsideSheet = await page.evaluate(() => {
        const sheet = document.querySelector('[data-testid="overview-bottom-sheet"]');
        return Boolean(sheet && sheet.contains(document.activeElement));
      });
      expect(focusInsideSheet).toBe(true);

      // Escape closes BottomSheet
      await page.keyboard.press("Escape");
      await expect(overviewSheet).toHaveCount(0);
      await expect(page.locator("html")).not.toHaveAttribute("data-vt-kind");

      // Re-open & swipe-down dismisses
      await requestsCard.click();
      await expect(overviewSheet).toBeVisible();
      const boxForClose = await waitForStableBox(dragZone);
      expect(boxForClose).not.toBeNull();
      if (boxForClose) {
        await dragPointer(
          page,
          boxForClose.x + boxForClose.width / 2,
          boxForClose.y + boxForClose.height / 2,
          boxForClose.x + boxForClose.width / 2,
          vp.height - 20,
          6,
        );
      }
      await expect(overviewSheet).toHaveCount(0);
      await expect(page.locator("html")).not.toHaveAttribute("data-vt-kind");

      // 2) Pull down to refresh at scrollY === 0 stretches orb & refetches /api/stats
      await page.evaluate(() => {
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(80);
      const beforePullRequests = statsRequests;
      await page.mouse.move(vp.width * 0.5, 140);
      await page.mouse.down();
      for (let i = 1; i <= 8; i += 1) {
        await page.mouse.move(vp.width * 0.5, 140 + (220 * i) / 8);
      }
      await expect(page.getByTestId("pull-refresh-indicator")).toHaveAttribute(
        "data-state",
        "ready",
      );
      const orbTransform = await page
        .getByTestId("pull-refresh-orb")
        .evaluate((el) => getComputedStyle(el).transform);
      expect(orbTransform).not.toBe("none");
      await page.mouse.up();
      await expect.poll(() => statsRequests, { timeout: 4000 }).toBeGreaterThan(beforePullRequests);
      await expect(page.getByTestId("pull-refresh-indicator")).toHaveAttribute(
        "data-state",
        "idle",
      );

      // 3) Swipe horizontally right -> left to navigate Overview -> Ask -> Log
      const mainBox = await waitForStableBox(page.locator("main"));
      const swipeY1 = mainBox ? mainBox.y + 40 : 180;
      await dragPointer(page, vp.width * 0.85, swipeY1, vp.width * 0.1, swipeY1);
      await expect(page).toHaveURL(/\/ask$/);
      await expect(page.locator("h1")).toBeVisible();
      await expect(page.locator("html")).not.toHaveAttribute("data-vt-kind");

      const askOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      );
      expect(askOverflow).toBe(true);

      const askHeadingBox = await page.locator("h1").boundingBox();
      const swipeY2 = askHeadingBox ? askHeadingBox.y + askHeadingBox.height / 2 : 180;
      await dragPointer(page, vp.width * 0.85, swipeY2, vp.width * 0.1, swipeY2);
      await expect(page).toHaveURL(/\/log$/);
      await expect(page.locator("html")).not.toHaveAttribute("data-vt-kind");

      // 4) Tap Log row card -> opens LogDrawer as BottomSheet on mobile
      await page.getByRole("button", { name: /Explain semantic cache invalidation/ }).click();
      const logSheet = page.getByTestId("log-bottom-sheet");
      await expect(logSheet).toBeVisible();
      await expect(logSheet).toHaveAttribute("data-snap", "half");
      await page.keyboard.press("Escape");
      await expect(logSheet).toBeHidden();

      const logOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      );
      expect(logOverflow).toBe(true);
    });
  });
}

test.describe("PWA manifest, dynamic theme-color & offline service worker", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("serves installable manifest, syncs meta theme-color with mood, and provides offline shell without caching API responses", async ({
    page,
    context,
  }) => {
    let hitStreak = false;

    await page.route("**/healthz", (route) =>
      route.fulfill({ json: { status: "ok" }, status: 200 }),
    );
    await page.route("**/api/stats", (route) =>
      route.fulfill({
        json: hitStreak ? HIT_STREAK_STATS : CALM_STATS,
        status: 200,
      }),
    );

    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByTestId("hero-saved")).toBeVisible();

    // 1) Verify installable manifest
    const manifest = await page.evaluate(async () => {
      const res = await fetch("/manifest.webmanifest");
      return (await res.json()) as {
        display: string;
        start_url: string;
        scope?: string;
        icons: Array<{ sizes: string }>;
      };
    });
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/");
    expect(manifest.icons.some((i) => i.sizes === "192x192")).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === "512x512")).toBe(true);

    // 2) Verify <meta name="theme-color"> tracks active mood
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#090612");
    hitStreak = true;
    await expect(page.locator("html")).toHaveAttribute("data-mood-theme", "hit-streak", {
      timeout: 5000,
    });
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#051116");

    // 3) Wait for Service Worker activation & verify API responses are NEVER cached
    const swStatus = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) {
        return { supported: false, active: false, cachedUrls: [] as string[] };
      }
      await navigator.serviceWorker.ready;
      const cacheNames = await caches.keys();
      const cachedUrls: string[] = [];
      for (const name of cacheNames) {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        for (const req of requests) {
          cachedUrls.push(new URL(req.url).pathname);
        }
      }
      return {
        supported: true,
        active: Boolean(navigator.serviceWorker.controller || cacheNames.length > 0),
        cachedUrls,
      };
    });

    expect(swStatus.supported).toBe(true);
    expect(swStatus.active).toBe(true);
    expect(swStatus.cachedUrls.length).toBeGreaterThan(0);
    expect(swStatus.cachedUrls.some((u) => u.startsWith("/api/"))).toBe(false);
    expect(swStatus.cachedUrls.some((u) => u === "/healthz")).toBe(false);
    expect(swStatus.cachedUrls.some((u) => u === "/" || u === "/index.html")).toBe(true);

    // 4) Go offline -> cached HTML shell still loads cleanly without throwing navigation error
    // First reload once while online so SW controller owns the page
    await page.reload({ waitUntil: "networkidle" });
    await context.setOffline(true);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#root")).not.toBeEmpty();
  });
});
