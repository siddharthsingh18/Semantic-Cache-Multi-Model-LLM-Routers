import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";

test.describe("Performance & bundle budgets", () => {
  test("initial JS stays under 200 kB gzipped and routes are code-split", () => {
    const distDir = path.resolve(process.cwd(), "dist");
    const html = readFileSync(path.join(distDir, "index.html"), "utf8");
    const assetMatches = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)).map(
      (m) => path.basename(m[1]),
    );
    expect(assetMatches.length).toBeGreaterThan(0);

    let initialJsGzipBytes = 0;
    const chunkBreakdown: Record<string, number> = {};
    for (const file of assetMatches) {
      const content = readFileSync(path.join(distDir, "assets", file));
      const gz = gzipSync(content).byteLength;
      chunkBreakdown[file] = gz;
      initialJsGzipBytes += gz;
    }

    const allJsFiles = readdirSync(path.join(distDir, "assets")).filter((f) => f.endsWith(".js"));
    expect(allJsFiles.some((f) => f.startsWith("AskPage-"))).toBe(true);
    expect(allJsFiles.some((f) => f.startsWith("LogPage-"))).toBe(true);
    expect(allJsFiles.some((f) => f.startsWith("SettingsPage-"))).toBe(true);
    expect(allJsFiles.some((f) => f.startsWith("auroraShader-"))).toBe(true);
    expect(allJsFiles.some((f) => f.startsWith("gatewayOrbShader-"))).toBe(true);
    expect(assetMatches.some((f) => f.startsWith("auroraShader-"))).toBe(false);
    expect(assetMatches.some((f) => f.startsWith("gatewayOrbShader-"))).toBe(false);

    // Budget: total initial HTML-preloaded/entry JS strictly < 200 kB gzipped
    console.log("Initial JS gzip bytes:", initialJsGzipBytes, chunkBreakdown);
    expect(initialJsGzipBytes).toBeLessThan(200 * 1024);
  });

  test("achieves LCP under 2.5 s on throttled mobile Slow-4G + 4x CPU", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

    await page.addInitScript(() => {
      const w = window as Window & { __e2eLcpMs?: number };
      w.__e2eLcpMs = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          w.__e2eLcpMs = entry.startTime;
        }
      }).observe({ type: "largest-contentful-paint", buffered: true });
    });

    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(200);
    const lcpMs = await page.evaluate(
      () => (window as Window & { __e2eLcpMs?: number }).__e2eLcpMs ?? 0,
    );
    console.log("Measured throttled mobile LCP (ms):", Math.round(lcpMs));
    expect(lcpMs).toBeGreaterThan(0);
    expect(lcpMs).toBeLessThan(2500);
  });

  test("pointer spotlight updates --mx/--my with zero layout shift and < 1 ms scripting per frame", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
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

    await page.addInitScript(() => {
      const w = window as Window & { __cls?: number };
      w.__cls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & { hadRecentInput?: boolean; value?: number };
          if (!shift.hadRecentInput) {
            w.__cls = (w.__cls ?? 0) + (shift.value ?? 0);
          }
        }
      }).observe({ type: "layout-shift", buffered: true });
    });

    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(900);
    const kpiCard = page.getByTestId("kpi-card-requests");
    await expect(kpiCard).toBeVisible();
    const box = await kpiCard.boundingBox();
    expect(box).not.toBeNull();

    const startX = (box?.x ?? 200) + 20;
    const startY = (box?.y ?? 200) + 20;

    // Measure synchronous dispatch scripting duration and CLS delta specifically during pointermove
    const timing = await page.evaluate(
      async ({ x0, y0 }) => {
        const w = window as Window & { __cls?: number };
        const clsBefore = w.__cls ?? 0;
        const dispatchMs: number[] = [];
        const el = document.querySelector("[data-testid='kpi-card-requests']") as HTMLElement;
        for (let i = 0; i < 30; i += 1) {
          const t0 = performance.now();
          el.dispatchEvent(
            new PointerEvent("pointermove", {
              bubbles: true,
              pointerType: "mouse",
              clientX: x0 + i * 2,
              clientY: y0 + i,
            }),
          );
          dispatchMs.push(performance.now() - t0);
          await new Promise<void>((r) => requestAnimationFrame(() => r()));
        }
        const clsAfter = w.__cls ?? 0;
        return {
          avgScriptingMs: dispatchMs.reduce((a, b) => a + b, 0) / dispatchMs.length,
          maxScriptingMs: Math.max(...dispatchMs),
          mx: el.style.getPropertyValue("--mx"),
          my: el.style.getPropertyValue("--my"),
          clsDelta: clsAfter - clsBefore,
          totalCls: clsAfter,
        };
      },
      { x0: startX, y0: startY },
    );

    console.log("Light model pointermove perf:", timing);
    expect(timing.mx).toMatch(/^\d+px$/);
    expect(timing.my).toMatch(/^\d+px$/);
    expect(timing.clsDelta).toBe(0);
    expect(timing.avgScriptingMs).toBeLessThan(1);
  });

  test("lazy WebGL aurora shader runs at 50% scale under 2 ms/frame and falls back cleanly on reduced motion", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(400);

    const shaderStats = await page.evaluate(() => {
      const container = document.querySelector("[data-testid='aurora-background']");
      const canvas = document.querySelector<HTMLCanvasElement>(
        "[data-testid='aurora-shader-canvas']",
      );
      return {
        mode: container?.getAttribute("data-aurora-mode") ?? null,
        canvasW: canvas?.width ?? 0,
        canvasH: canvas?.height ?? 0,
        lastFrameMs: canvas ? Number(canvas.dataset.lastFrameMs ?? "0") : null,
      };
    });

    console.log("WebGL aurora shader stats (390x844):", shaderStats);
    if (shaderStats.mode === "webgl") {
      expect(shaderStats.canvasW).toBeLessThanOrEqual(windowSizeCap(390));
      expect(shaderStats.lastFrameMs ?? 0).toBeLessThan(2);
    }

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForTimeout(100);
    const reducedMode = await page
      .locator("[data-testid='aurora-background']")
      .getAttribute("data-aurora-mode");
    expect(reducedMode).toBe("css-fallback");
  });

  test("Orb v2 lazy-loads WebGL shader in active motion and drops cleanly to static canvas under reduced motion", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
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
    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(300);

    const orb = page.getByTestId("gateway-orb");
    await expect(orb).toBeVisible();
    await expect(orb).toHaveAttribute("data-orb-renderer", "webgl");
    const renderer = await orb.getAttribute("data-orb-renderer");
    const tier = await orb.getAttribute("data-orb-tier");
    console.log("Orb v2 active mode:", { renderer, tier });
    expect(["high", "medium", "low"]).toContain(tier);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(orb).toHaveAttribute("data-orb-renderer", "canvas2d");
  });
});

function windowSizeCap(logicalWidth: number): number {
  return Math.ceil(logicalWidth * 2 * 0.5) + 1;
}
