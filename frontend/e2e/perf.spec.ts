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
});
