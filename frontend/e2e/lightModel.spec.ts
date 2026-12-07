import { expect, test } from "@playwright/test";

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
  cum_cost: [0.05, 0.53],
  cum_base: [1.1, 5.23],
  latencies: [4, 280],
  guard: true,
};

test.describe("Consistent light model", () => {
  test("cards follow pointer via --mx/--my with zero layout shift and < 1 ms scripting per frame", async ({
    page,
    context,
  }) => {
    await page.route("**/healthz", (route) =>
      route.fulfill({ json: { status: "ok" }, status: 200 }),
    );
    await page.route("**/api/stats", (route) => route.fulfill({ json: MOCK_STATS, status: 200 }));

    await page.addInitScript(() => {
      (window as unknown as { __cls?: number; __clsSources?: string[] }).__cls = 0;
      (window as unknown as { __clsSources: string[] }).__clsSources = [];
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const shift = entry as PerformanceEntry & {
              value?: number;
              hadRecentInput?: boolean;
              sources?: Array<{ node?: Element | null }>;
            };
            if (!shift.hadRecentInput) {
              (window as unknown as { __cls: number }).__cls += shift.value ?? 0;
              const desc = (shift.sources ?? [])
                .map((s) => {
                  const el = s.node;
                  if (!el) return "unknown";
                  return `${el.tagName}.${(el.getAttribute("class") ?? "").slice(0, 40)}`;
                })
                .join(",");
              (window as unknown as { __clsSources: string[] }).__clsSources.push(
                `${String(shift.value ?? 0)}@${desc}`,
              );
            }
          }
        }).observe({ type: "layout-shift", buffered: true });
      } catch {
        // Ignore if unsupported
      }
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByTestId("hero-saved").waitFor({ state: "visible" });
    await page.waitForTimeout(800);

    const heroCard = page.locator("[data-glass-card='true']").first();
    const box = await heroCard.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;

    // Reset CLS counter after initial route settle before pointer sweep
    await page.evaluate(() => {
      (window as unknown as { __cls: number; __clsSources: string[] }).__cls = 0;
      (window as unknown as { __clsSources: string[] }).__clsSources = [];
    });

    const cdp = await context.newCDPSession(page);
    await cdp.send("Tracing.start", {
      categories: "devtools.timeline,disabled-by-default-devtools.timeline",
    });

    const traceEvents: Array<{
      name?: string;
      dur?: number;
      ts?: number;
      ph?: string;
    }> = [];
    cdp.on("Tracing.dataCollected", (payload: { value?: typeof traceEvents }) => {
      if (payload.value) {
        traceEvents.push(...payload.value);
      }
    });

    const traceComplete = new Promise<void>((resolve) => {
      cdp.once("Tracing.tracingComplete", () => {
        resolve();
      });
    });

    // Sweep pointer smoothly across hero card and neighbor cards (~24 frames)
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const px = box.x + 24 + ((box.width - 48) * i) / steps;
      const py = box.y + 24 + (box.height - 48) * ((i % 4) / 3);
      await page.mouse.move(px, py);
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => {
              resolve();
            });
          }),
      );
    }

    await cdp.send("Tracing.end");
    await traceComplete;
    await cdp.detach();

    // Verify spotlight updated --mx / --my and data-pointer-lit on the card
    const cardState = await heroCard.evaluate((el) => ({
      lit: el.getAttribute("data-pointer-lit"),
      mx: el.style.getPropertyValue("--mx"),
      my: el.style.getPropertyValue("--my"),
    }));
    expect(cardState.lit).toBe("true");
    expect(cardState.mx).toMatch(/px$/);
    expect(cardState.my).toMatch(/px$/);

    // Zero layout shift from pointer sweep
    const cls = await page.evaluate(() => (window as unknown as { __cls?: number }).__cls ?? 0);
    const clsSources = await page.evaluate(
      () => (window as unknown as { __clsSources?: string[] }).__clsSources ?? [],
    );
    expect(cls, `Unexpected layout shifts: ${clsSources.join("; ")}`).toBe(0);

    // Analyze trace scripting events (FireAnimationFrame, EventDispatch for pointermove, FunctionCall)
    const scriptDurationsUs = traceEvents
      .filter(
        (e) =>
          (e.name === "FireAnimationFrame" ||
            e.name === "EventDispatch" ||
            e.name === "FunctionCall") &&
          typeof e.dur === "number",
      )
      .map((e) => (e.dur ?? 0) / 1000);

    const rafDurationsMs = traceEvents
      .filter((e) => e.name === "FireAnimationFrame" && typeof e.dur === "number")
      .map((e) => (e.dur ?? 0) / 1000);

    const maxRafMs = rafDurationsMs.length ? Math.max(...rafDurationsMs) : 0;
    const avgRafMs = rafDurationsMs.length
      ? rafDurationsMs.reduce((a, b) => a + b, 0) / rafDurationsMs.length
      : 0;
    const maxScriptEventMs = scriptDurationsUs.length ? Math.max(...scriptDurationsUs) : 0;

    console.log(
      JSON.stringify({
        rafFramesSampled: rafDurationsMs.length,
        avgRafScriptingMs: Number(avgRafMs.toFixed(4)),
        maxRafScriptingMs: Number(maxRafMs.toFixed(4)),
        maxScriptEventMs: Number(maxScriptEventMs.toFixed(4)),
        cls,
      }),
    );

    expect(avgRafMs).toBeLessThan(1.0);
    expect(maxRafMs).toBeLessThan(1.0);
  });

  test("touch context applies press glow without enabling hover spotlight", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();

    await page.goto("/design", { waitUntil: "networkidle" });
    await page.evaluate(() => {
      const el =
        document.querySelector("[data-testid='touch-card']") ??
        Array.from(document.querySelectorAll("[data-glass-card='true']")).find(
          (node) => node.getAttribute("data-pressable") === "true",
        );
      el?.scrollIntoView({ block: "center" });
    });

    const hoverMatches = await page.evaluate(
      () => window.matchMedia("(hover: hover) and (pointer: fine)").matches,
    );
    expect(hoverMatches).toBe(false);

    const pressableCard = page.locator("[data-glass-card='true'][data-pressable='true']").first();
    await expect(pressableCard).toBeVisible();

    const box = await pressableCard.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;

    await page.evaluate(() => {
      const card = document.querySelector("[data-glass-card='true'][data-pressable='true']");
      if (!card) return;
      const evt = new PointerEvent("pointerdown", {
        bubbles: true,
        pointerType: "touch",
      });
      card.dispatchEvent(evt);
    });

    await expect(pressableCard).toHaveAttribute("data-touch-lit", "true");
    await expect(pressableCard).not.toHaveAttribute("data-pointer-lit", "true");

    await context.close();
  });
});
