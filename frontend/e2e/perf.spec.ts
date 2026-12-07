import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { expect, test } from "@playwright/test";

const DIST_DIR = path.resolve(import.meta.dirname, "..", "dist");
const BUDGET_INITIAL_JS_GZIP_BYTES = 200 * 1024;
const BUDGET_MOBILE_LCP_MS = 2500;

test.describe("Performance budget", () => {
  test("initial JS < 200 kB gzipped, route chunks split, and LCP < 2.5s on throttled mobile", async ({
    page,
    context,
  }) => {
    const indexHtml = fs.readFileSync(path.join(DIST_DIR, "index.html"), "utf-8");
    const entryMatches = [...indexHtml.matchAll(/src="(\/assets\/[^"]+\.js)"/g)];
    const entryFiles = entryMatches.map((m) => m[1]);
    expect(entryFiles.length).toBeGreaterThan(0);

    const allDistJs = fs
      .readdirSync(path.join(DIST_DIR, "assets"))
      .filter((f) => f.endsWith(".js"));

    // Route-level code splitting verification: entry + Overview + Ask + Log + Settings + Design chunks
    expect(allDistJs.length).toBeGreaterThanOrEqual(5);

    const loadedInitialAssets = new Set<string>();
    page.on("response", (res) => {
      const url = res.url();
      if (url.includes("/assets/") && url.endsWith(".js") && res.status() === 200) {
        const assetPath = new URL(url).pathname.replace(/^\//, "");
        loadedInitialAssets.add(assetPath);
      }
    });

    await page.route("**/healthz", (route) =>
      route.fulfill({ json: { status: "ok" }, status: 200 }),
    );
    await page.route("**/api/stats", (route) =>
      route.fulfill({
        json: {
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
        },
        status: 200,
      }),
    );

    // Throttled mobile profile: 390x844 viewport, Slow 4G network + 4x CPU throttle via CDP
    await page.setViewportSize({ width: 390, height: 844 });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
      latency: 150,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

    await page.addInitScript(() => {
      (window as unknown as { __lcpMs?: number }).__lcpMs = 0;
      try {
        new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries.at(-1);
          if (last) {
            (window as unknown as { __lcpMs?: number }).__lcpMs = last.startTime;
          }
        }).observe({ type: "largest-contentful-paint", buffered: true });
      } catch {
        // Ignore if unsupported
      }
    });

    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByTestId("hero-saved").waitFor({ state: "visible" });
    await page.waitForTimeout(200);

    const lcpMs = await page.evaluate(
      () => (window as unknown as { __lcpMs?: number }).__lcpMs ?? 0,
    );

    let initialJsGzipBytes = 0;
    const initialChunks: Array<{ file: string; rawKb: number; gzipKb: number }> = [];
    for (const rel of loadedInitialAssets) {
      const fullPath = path.join(DIST_DIR, rel);
      const buf = fs.readFileSync(fullPath);
      const gz = zlib.gzipSync(buf).length;
      initialJsGzipBytes += gz;
      initialChunks.push({
        file: path.basename(rel),
        rawKb: Number((buf.length / 1024).toFixed(2)),
        gzipKb: Number((gz / 1024).toFixed(2)),
      });
    }

    console.log(
      JSON.stringify(
        {
          totalDistJsChunks: allDistJs.length,
          initialJsGzipKb: Number((initialJsGzipBytes / 1024).toFixed(2)),
          budgetKb: 200,
          initialChunks,
          throttledMobileLcpMs: Number(lcpMs.toFixed(1)),
          lcpBudgetMs: BUDGET_MOBILE_LCP_MS,
        },
        null,
        2,
      ),
    );

    expect(initialJsGzipBytes).toBeLessThan(BUDGET_INITIAL_JS_GZIP_BYTES);
    expect(lcpMs).toBeGreaterThan(0);
    expect(lcpMs).toBeLessThan(BUDGET_MOBILE_LCP_MS);
  });
});
