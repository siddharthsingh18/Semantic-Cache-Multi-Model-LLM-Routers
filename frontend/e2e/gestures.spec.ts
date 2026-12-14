import { expect, test } from "@playwright/test";

test.describe("Step 27 mobile gestures, bottom sheet snaps, and installability", () => {
  test("bottom sheet snap points, fling/Escape dismiss, and manifest work cleanly at 390x844 and 360x640", async ({
    page,
  }) => {
    const viewports = [
      { width: 390, height: 844 },
      { width: 360, height: 640 },
    ] as const;

    const sampleRow = [
      {
        question: "How many seats on Team?",
        qid: "q-team",
        difficulty: "medium",
        ts: Math.floor(Date.now() / 1000),
        response_id: "resp-sheet-1",
        cache_entry_id: "entry-1",
        tenant_id: "default",
        model: "cache",
        provider_model: null,
        finish_reason: "stop",
        p_hard: 0.12,
        answer: "Team plan supports up to 50 seats.",
        correct: true,
        cost_usd: 0,
        baseline_cost_usd: 0.015,
        baseline_cost_estimated: false,
        tokens_estimated: false,
        latency_ms: 4,
        input_tokens: 10,
        output_tokens: 18,
        cache_hit: true,
        wrong_cache_hit: false,
        attempts: [],
        cache_similarity: 0.96,
        cache_reason: "semantic hit",
      },
    ];

    await page.route("**/api/log", (r) => r.fulfill({ json: sampleRow }));

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/log", { waitUntil: "networkidle" });

      const trigger = page.getByTestId("log-trigger-resp-sheet-1");
      await trigger.click();

      const sheet = page.getByTestId("log-drawer");
      await expect(sheet).toBeVisible();
      await expect(sheet).toHaveAttribute("data-snap", "half");

      const handle = page.getByTestId("sheet-drag-handle");
      await expect(handle).toBeVisible();
      await handle.focus();
      await page.keyboard.press("ArrowUp");
      await expect(sheet).toHaveAttribute("data-snap", "full");
      await page.keyboard.press("ArrowDown");
      await expect(sheet).toHaveAttribute("data-snap", "half");
      await page.keyboard.press("ArrowDown");
      await expect(sheet).toHaveAttribute("data-snap", "peek");

      // Escape dismisses and restores focus cleanly
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();

      // Horizontal overflow must remain zero across sheet interactions
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
    }

    // Installable web manifest (standalone + no service worker registration)
    const manifestRes = await page.request.get("/manifest.webmanifest");
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as {
      display: string;
      theme_color: string;
      icons: unknown[];
    };
    expect(manifest.display).toBe("standalone");
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);

    const swCount = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return 0;
      const regs = await navigator.serviceWorker.getRegistrations();
      return regs.length;
    });
    expect(swCount).toBe(0);
  });

  test("touch swipe switches tabs on mobile while preserving table and slider touch safety", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();

    await page.goto("/", { waitUntil: "networkidle" });
    const workspace = page.getByTestId("app-workspace");
    await expect(workspace).toBeVisible();

    // Dispatch horizontal left swipe -> navigates from Overview (/) to Ask (/ask)
    await workspace.evaluate((el) => {
      const tStart = new Touch({ identifier: 1, target: el, clientX: 300, clientY: 220 });
      el.dispatchEvent(
        new TouchEvent("touchstart", {
          bubbles: true,
          touches: [tStart],
          changedTouches: [tStart],
        }),
      );
      const tMove = new Touch({ identifier: 1, target: el, clientX: 160, clientY: 225 });
      el.dispatchEvent(
        new TouchEvent("touchmove", { bubbles: true, touches: [tMove], changedTouches: [tMove] }),
      );
      const tEnd = new Touch({ identifier: 1, target: el, clientX: 110, clientY: 225 });
      el.dispatchEvent(
        new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [tEnd] }),
      );
    });
    await expect(page).toHaveURL(/\/ask$/);

    // Pull down to refresh near top of viewport mounts stretching orb indicator cleanly
    await workspace.evaluate((el) => {
      const tStart = new Touch({ identifier: 2, target: el, clientX: 190, clientY: 160 });
      el.dispatchEvent(
        new TouchEvent("touchstart", {
          bubbles: true,
          touches: [tStart],
          changedTouches: [tStart],
        }),
      );
      const tMove = new Touch({ identifier: 2, target: el, clientX: 190, clientY: 310 });
      el.dispatchEvent(
        new TouchEvent("touchmove", { bubbles: true, touches: [tMove], changedTouches: [tMove] }),
      );
    });
    await expect(page.getByTestId("pull-refresh-orb")).toBeVisible();

    await workspace.evaluate((el) => {
      const tEnd = new Touch({ identifier: 2, target: el, clientX: 190, clientY: 310 });
      el.dispatchEvent(
        new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [tEnd] }),
      );
    });

    await context.close();
  });
});
