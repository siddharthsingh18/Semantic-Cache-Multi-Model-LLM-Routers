import { expect, type Page, test } from "@playwright/test";

const MOCK_STATS = {
  n: 320,
  cost: 0.48,
  baseline: 5.4,
  baseline_cost_estimated: false,
  savings: 0.911,
  hit_rate: 0.86,
  p50: 4,
  p95: 250,
  accuracy: 0.96,
  split: { cache: 275, small: 30, large: 15 },
  wrong_cache_hits: 0,
  blocked: 12,
  cache_errors: 1,
  cum_cost: [0.08, 0.24, 0.38, 0.48],
  cum_base: [1.2, 2.5, 4.0, 5.4],
  latencies: [3, 4, 9, 45, 210, 250],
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
    correct: false,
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

async function installApiMocks(page: Page) {
  await page.route("**/healthz", (route) => route.fulfill({ json: { status: "ok" }, status: 200 }));
  await page.route("**/api/stats", (route) => route.fulfill({ json: MOCK_STATS, status: 200 }));
  await page.route("**/api/log", (route) => route.fulfill({ json: MOCK_LOG, status: 200 }));
  await page.route("**/api/examples", (route) =>
    route.fulfill({ json: ["What is the price of the Pro plan?"], status: 200 }),
  );
}

async function installCanvasDrawTracker(page: Page) {
  await page.addInitScript(() => {
    type WindowWithTracker = Window & {
      __canvasDraws?: Record<string, number>;
      __resetCanvasDraws?: () => void;
    };
    const win = window as WindowWithTracker;
    const counts: Record<string, number> = {};
    win.__canvasDraws = counts;
    win.__resetCanvasDraws = () => {
      for (const k of Object.keys(counts)) {
        counts[k] = 0;
      }
    };

    const bump = (canvas: HTMLCanvasElement | null | undefined) => {
      const id =
        canvas?.getAttribute("data-testid") ||
        canvas?.id ||
        canvas?.className ||
        "anonymous-canvas";
      counts[id] = (counts[id] ?? 0) + 1;
    };

    const wrapCanvasMethod = (proto: object | undefined, method: string) => {
      if (!proto) return;
      const table = proto as Record<string, ((...args: unknown[]) => unknown) | undefined>;
      const orig = table[method];
      if (typeof orig !== "function") return;
      table[method] = function (this: { canvas?: HTMLCanvasElement }, ...args: unknown[]) {
        bump(this.canvas);
        orig.apply(this, args);
      };
    };

    wrapCanvasMethod(CanvasRenderingContext2D.prototype, "fillRect");
    wrapCanvasMethod(CanvasRenderingContext2D.prototype, "drawImage");

    if (typeof WebGLRenderingContext !== "undefined") {
      wrapCanvasMethod(WebGLRenderingContext.prototype, "drawArrays");
      wrapCanvasMethod(WebGLRenderingContext.prototype, "drawElements");
    }

    if (typeof WebGL2RenderingContext !== "undefined") {
      wrapCanvasMethod(WebGL2RenderingContext.prototype, "drawArrays");
      wrapCanvasMethod(WebGL2RenderingContext.prototype, "drawElements");
    }
  });
}

test.describe("Motion preference, canvas halting, non-colour cues & flash safety", () => {
  test("Settings Motion control (Full / Reduced / Off) overrides OS setting across CSS, View Transitions, and shaders", async ({
    page,
  }) => {
    await installApiMocks(page);
    // Start with OS prefers-reduced-motion: reduce
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/settings", { waitUntil: "networkidle" });

    // Default follows OS reduced motion
    await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced");
    await expect(page.getByTestId("active-motion-badge")).toContainText("Reduced");

    // Override OS reduce -> Full
    const motionCard = page.getByTestId("motion-settings-card");
    await motionCard.getByRole("button", { name: "Full" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-motion", "full");
    await expect(page.getByTestId("active-motion-badge")).toContainText(
      "Full · overrides OS reduced",
    );

    // Persistence across reload while OS still prefers reduced motion
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-motion", "full");

    // Overview orb & aurora should be permitted to run under Full override
    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(250);
    await expect(page.getByTestId("gateway-orb")).toHaveAttribute("data-running", "true");
    await expect(page.getByTestId("aurora-background")).not.toHaveAttribute(
      "data-fallback-reason",
      "reduced-motion",
    );

    // Switch back to Settings with OS normal motion, select Off, verify CSS transitionDuration is 0s
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/settings", { waitUntil: "networkidle" });
    await page.getByTestId("motion-settings-card").getByRole("button", { name: "Off" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
    await expect(page.getByTestId("active-motion-badge")).toContainText("Off · overrides OS full");

    const cssOffCheck = await page.evaluate(() => {
      const btn = document.querySelector("button");
      const btnStyle = btn ? getComputedStyle(btn) : null;
      const bodyStyle = getComputedStyle(document.body);
      return {
        btnTransitionDuration: btnStyle?.transitionDuration ?? "",
        bodyAnimationDuration: bodyStyle.animationDuration,
        motionAttr: document.documentElement.dataset.motion,
      };
    });
    expect(cssOffCheck.motionAttr).toBe("off");
    expect(cssOffCheck.btnTransitionDuration).toBe("0s");
    expect(cssOffCheck.bodyAnimationDuration).toBe("0s");

    // Reset to OS default cleanly
    await page.getByRole("button", { name: "Follow OS default" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-motion", "full");
  });

  for (const mode of ["reduced", "off"] as const) {
    test(`Motion=${mode} stops ALL canvases (zero continuous draw calls) across Overview and Welcome`, async ({
      page,
    }) => {
      await page.addInitScript((pref) => {
        window.localStorage.setItem("gateway.motionPref.v1", pref);
      }, mode);
      await installCanvasDrawTracker(page);
      await installApiMocks(page);
      await page.setViewportSize({ width: 1280, height: 900 });

      await page.goto("/", { waitUntil: "networkidle" });
      await page.waitForTimeout(350);

      // Verify state attributes report stopped canvases
      await expect(page.locator("html")).toHaveAttribute("data-motion", mode);
      await expect(page.getByTestId("gateway-orb")).toHaveAttribute("data-running", "false");
      await expect(page.getByTestId("aurora-background")).toHaveAttribute("data-paused", "true");
      await expect(page.getByTestId("aurora-background")).toHaveAttribute(
        "data-fallback-reason",
        "reduced-motion",
      );
      await expect(page.getByTestId("gateway-orb-3d")).toHaveCount(0);

      // Reset counters after initial static snapshot, then monitor 650ms for any continuous canvas draws
      await page.evaluate(() => {
        (window as Window & { __resetCanvasDraws?: () => void }).__resetCanvasDraws?.();
      });
      await page.waitForTimeout(650);

      const drawsAfterSettle = await page.evaluate(() => {
        const w = window as Window & { __canvasDraws?: Record<string, number> };
        const entries = Object.entries(w.__canvasDraws ?? {});
        const total = entries.reduce((sum, [, count]) => sum + count, 0);
        return { total, entries };
      });
      expect(
        drawsAfterSettle.total,
        `Expected 0 canvas draw calls under motion=${mode} on Overview, saw ${JSON.stringify(drawsAfterSettle.entries)}`,
      ).toBe(0);

      // Also check Welcome landing stage canvas stays stopped
      await page.goto("/welcome", { waitUntil: "networkidle" });
      await page.waitForTimeout(300);
      await page.evaluate(() => {
        (window as Window & { __resetCanvasDraws?: () => void }).__resetCanvasDraws?.();
      });
      await page.waitForTimeout(550);

      const welcomeDraws = await page.evaluate(() => {
        const w = window as Window & { __canvasDraws?: Record<string, number> };
        const entries = Object.entries(w.__canvasDraws ?? {});
        return {
          total: entries.reduce((sum, [, count]) => sum + count, 0),
          entries,
        };
      });
      expect(
        welcomeDraws.total,
        `Expected 0 canvas draw calls under motion=${mode} on Welcome, saw ${JSON.stringify(welcomeDraws.entries)}`,
      ).toBe(0);
    });
  }

  test("pairs hit, block, and error states with icons + labels and keeps CSS animations <= 3 Hz", async ({
    page,
  }) => {
    await installApiMocks(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });

    // Hero signal counts group exposes explicit hit, block, and error labels paired with SVG icons
    const signals = page.getByLabel("Gateway signal counts");
    await expect(signals).toContainText("275 hits");
    await expect(signals).toContainText("12 blocked");
    await expect(signals).toContainText("1 errors");
    expect(await signals.locator("svg").count()).toBe(3);

    // Check stylesheet keyframe frequencies on active animations: none faster than 3 Hz (< 334ms period)
    const fastAnimations = await page.evaluate(() => {
      const violations: Array<{ selector: string; durationMs: number; name: string }> = [];
      for (const sheet of Array.from(document.styleSheets)) {
        let rules: CSSRuleList;
        try {
          rules = sheet.cssRules;
        } catch {
          continue;
        }
        for (const rule of Array.from(rules)) {
          if (rule instanceof CSSStyleRule && rule.style.animationIterationCount === "infinite") {
            const dur = rule.style.animationDuration;
            const ms = dur.endsWith("ms")
              ? parseFloat(dur)
              : dur.endsWith("s")
                ? parseFloat(dur) * 1000
                : 0;
            if (ms > 0 && ms < 334) {
              violations.push({
                selector: rule.selectorText,
                durationMs: ms,
                name: rule.style.animationName,
              });
            }
          }
        }
      }
      return violations;
    });
    expect(fastAnimations).toEqual([]);

    // Log table pairs icons + text labels for hits, guard blocks, and wrong answers
    await page.goto("/log", { waitUntil: "networkidle" });
    await expect(page.getByText("hit 0.96")).toBeVisible();
    await expect(page.getByText("guard blocked")).toBeVisible();
    await expect(page.getByLabel("wrong answer")).toContainText("wrong");
    expect(await page.getByLabel("wrong answer").locator("svg").count()).toBe(1);
  });
});
