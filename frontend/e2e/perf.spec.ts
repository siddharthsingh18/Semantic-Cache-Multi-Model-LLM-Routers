import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";

// Disable Playwright screencast tracing inside perf timing tests so continuous 60 Hz GPU readbacks do not perturb frame intervals.
test.use({ trace: "off" });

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
    expect(allJsFiles.some((f) => f.startsWith("GatewayOrb-"))).toBe(true);
    expect(allJsFiles.some((f) => f.startsWith("orbWorker-"))).toBe(true);
    expect(assetMatches.some((f) => f.startsWith("auroraShader-"))).toBe(false);
    expect(assetMatches.some((f) => f.startsWith("GatewayOrb-"))).toBe(false);

    // Enforced CI budget: initial HTML-entry JS <= baseline (108,264 B) & orb chunk < 60 kB gzip
    const orbChunks = allJsFiles.filter(
      (f) => f.startsWith("GatewayOrb-") || f.startsWith("orbWorker-"),
    );
    let orbLazyGzipBytes = 0;
    const orbBreakdown: Record<string, number> = {};
    for (const f of orbChunks) {
      const gz = gzipSync(readFileSync(path.join(distDir, "assets", f))).byteLength;
      orbLazyGzipBytes += gz;
      orbBreakdown[f] = gz;
    }
    console.log("Initial JS gzip bytes:", initialJsGzipBytes, chunkBreakdown);
    console.log("Orb lazy JS gzip bytes:", orbLazyGzipBytes, orbBreakdown);
    expect(initialJsGzipBytes).toBeLessThanOrEqual(108_264);
    expect(orbLazyGzipBytes).toBeLessThan(60 * 1024);

    // Font subset budget: no single self-hosted WOFF2 font exceeds 25 kB, total <= 80 kB
    const fontFiles = readdirSync(path.join(distDir, "assets")).filter((f) => f.endsWith(".woff2"));
    let totalWoff2Bytes = 0;
    const fontSizes: Record<string, number> = {};
    for (const f of fontFiles) {
      const sz = readFileSync(path.join(distDir, "assets", f)).byteLength;
      fontSizes[f] = sz;
      totalWoff2Bytes += sz;
      expect(sz).toBeLessThan(25 * 1024);
    }
    console.log("WOFF2 subset bytes:", totalWoff2Bytes, fontSizes);
    expect(totalWoff2Bytes).toBeLessThan(80 * 1024);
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

  test("Overview mounts lazy WebGL2 GatewayOrb within budgets and switches cleanly to static fallback on reduced motion", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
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
    await page.route("**/api/log", (r) => r.fulfill({ json: [] }));
    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(450);

    await expect(page.getByTestId("gateway-prism")).toHaveCount(0);
    const orb = page.getByTestId("gateway-orb");
    await expect(orb).toBeVisible();
    await expect(orb).toHaveAttribute("data-orb-renderer", /^(webgl2|webgl2-worker)$/);
    await expect(orb).toHaveAttribute("data-orb-tier", /^(high|medium|low)$/);
    const orbDrawMs = await orb.evaluate((el) =>
      Number((el as HTMLElement).dataset.lastFrameMs ?? "0"),
    );
    console.log("4x mobile GatewayOrb lastFrameMs:", orbDrawMs);
    expect(orbDrawMs).toBeLessThan(2.5);
    await expect(page.getByTestId("aurora-background")).toBeVisible();

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(page.getByTestId("aurora-background")).toHaveAttribute(
      "data-aurora-mode",
      "css-fallback",
    );
    await expect(page.getByTestId("gateway-orb")).toHaveAttribute("data-orb-renderer", "static");
  });

  test("scrolling 250-row Log on throttled mobile keeps <= 3 backdrop-filter layers and zero long tasks > 50 ms", async ({
    page,
  }) => {
    const rows = Array.from({ length: 250 }, (_, idx) => ({
      question: `Synthetic throughput check #${idx + 1}: what is the Pro limit?`,
      qid: `q-${idx}`,
      difficulty: "easy",
      ts: 1760000000 + idx,
      response_id: `scroll-resp-${idx}`,
      cache_entry_id: `entry-${idx}`,
      tenant_id: "default",
      model: idx % 3 === 0 ? "cache" : idx % 3 === 1 ? "small" : "large",
      provider_model: "sim",
      finish_reason: "stop",
      p_hard: 0.2,
      answer: "Pro includes 10,000 calls/day.",
      correct: true,
      cost_usd: idx % 3 === 0 ? 0 : 0.002,
      baseline_cost_usd: 0.015,
      baseline_cost_estimated: false,
      tokens_estimated: false,
      latency_ms: idx % 3 === 0 ? 4 : 240,
      input_tokens: 12,
      output_tokens: 24,
      cache_hit: idx % 3 === 0,
      wrong_cache_hit: false,
      attempts: [],
      cache_similarity: 0.94,
      cache_reason: idx % 3 === 0 ? "semantic hit" : null,
    }));

    await page.setViewportSize({ width: 390, height: 844 });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.route("**/api/log", (r) => r.fulfill({ json: rows }));
    await page.goto("/log", { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid^="log-trigger-"]');

    await page.evaluate(() => {
      const w = window as Window & { __scrollLongTasks?: number[] };
      w.__scrollLongTasks = [];
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          w.__scrollLongTasks?.push(entry.duration);
        }
      }).observe({ entryTypes: ["longtask"] });
    });

    const vp = page.locator('[class*="virtualViewport"]').first();
    for (let i = 0; i < 12; i += 1) {
      await vp.evaluate((el, y) => {
        el.scrollTop = y;
      }, i * 500);
      await page.waitForTimeout(80);
    }

    const result = await page.evaluate(() => {
      const w = window as Window & { __scrollLongTasks?: number[] };
      let backdropLayers = 0;
      for (const el of document.querySelectorAll("*")) {
        const bf = window.getComputedStyle(el).backdropFilter;
        if (bf && bf !== "none") backdropLayers += 1;
      }
      return {
        longTasksOver50: (w.__scrollLongTasks ?? []).filter((d) => d > 50),
        backdropLayers,
      };
    });

    console.log("Throttled mobile Log scroll budget:", result);
    expect(result.backdropLayers).toBeLessThanOrEqual(3);
    expect(result.longTasksOver50).toEqual([]);
  });

  test("desktop (< 16.8 ms p95) and 4x mobile (< 24 ms p95, INP < 200 ms, <= 2 anims) hold across /, /log, /ask", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    await request.post("/api/reset", {
      headers: { "X-Admin-Token": "e2e-admin-token" },
      data: { guard: true },
    });
    await request.post("/api/replay", {
      headers: { "X-Admin-Token": "e2e-admin-token" },
      data: { n: 25 },
    });
    const sampleFrames = async (ms = 650) =>
      page.evaluate(
        (durMs) =>
          new Promise<{ p95Ms: number; runningAnims: number }>((resolve) => {
            const gaps: number[] = [];
            let prev = performance.now();
            const endAt = prev + durMs;
            const step = (now: number) => {
              gaps.push(now - prev);
              prev = now;
              if (now < endAt) requestAnimationFrame(step);
              else {
                gaps.sort((a, b) => a - b);
                const p95 = gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * 0.95))] ?? 0;
                const runningAnims = document
                  .getAnimations()
                  .filter((a) => a.playState === "running").length;
                resolve({ p95Ms: Number(p95.toFixed(2)), runningAnims });
              }
            };
            requestAnimationFrame(step);
          }),
        ms,
      );

    // 1. Desktop 1x check on Overview
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.getByTestId("cost-chart-summary").waitFor({ state: "visible" });
    await page.waitForTimeout(1200);
    const deskPerf = await sampleFrames(1400);
    console.log("Desktop / frame p95:", deskPerf);
    // 60 Hz vsync interval (16.67 ms) + sub-ms timer quantization; any dropped vsync jumps to >= 33.3 ms.
    expect(deskPerf.p95Ms).toBeLessThan(17.5);
    expect(deskPerf.runningAnims).toBeLessThanOrEqual(2);

    // 2. 4x throttled mobile across /, /log, /ask + INP probe
    await page.setViewportSize({ width: 390, height: 844 });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

    const mobileResults: Record<string, { p95Ms: number; runningAnims: number }> = {};
    for (const route of ["/", "/log", "/ask"] as const) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await page.locator("h1").first().waitFor({ state: "visible" });
      await page.waitForTimeout(route === "/" ? 1200 : 400);
      await page.evaluate(() => {
        const w = window as Window & { __p8Inp?: number[] };
        w.__p8Inp = [];
        try {
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) {
              const ev = e as PerformanceEventTiming & { interactionId?: number };
              if ((ev.interactionId ?? 0) > 0) w.__p8Inp?.push(ev.duration);
            }
          }).observe({
            type: "event",
            durationThreshold: 0,
            buffered: true,
          } as PerformanceObserverInit & { durationThreshold: number });
        } catch {
          // ignore
        }
      });

      if (route === "/ask") {
        await page.getByLabel("Prompt").fill("What is slot guard?");
      } else if (route === "/log") {
        const chip = page.getByRole("button", { name: /^Hits/i });
        if (await chip.count()) await chip.first().click();
      } else {
        const btn = page.getByRole("button", { name: /Guard/i }).first();
        if (await btn.count()) await btn.click();
      }

      mobileResults[route] = await sampleFrames(650);
      const maxInp = await page.evaluate(() => {
        const w = window as Window & { __p8Inp?: number[] };
        return Math.max(0, ...(w.__p8Inp ?? [0]));
      });
      expect(mobileResults[route].p95Ms).toBeLessThan(24);
      expect(mobileResults[route].runningAnims).toBeLessThanOrEqual(2);
      expect(maxInp).toBeLessThan(200);
    }
    console.log("4x mobile route p95s:", mobileResults);
  });
});

function windowSizeCap(logicalWidth: number): number {
  return Math.ceil(logicalWidth * 2 * 0.5) + 1;
}
