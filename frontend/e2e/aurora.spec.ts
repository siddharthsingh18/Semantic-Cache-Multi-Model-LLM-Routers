import { expect, type Page, test } from "@playwright/test";

function srgbChannelToLinear(c255: number): number {
  const c = c255 / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relativeLuminance(rgb: readonly [number, number, number]): number {
  return (
    0.2126 * srgbChannelToLinear(rgb[0]) +
    0.7152 * srgbChannelToLinear(rgb[1]) +
    0.0722 * srgbChannelToLinear(rgb[2])
  );
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function contrastRatio(fgHex: string, bgRgb: readonly [number, number, number]): number {
  const l1 = relativeLuminance(hexToRgb(fgHex));
  const l2 = relativeLuminance(bgRgb);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

async function installApiMocks(page: Page) {
  await page.route("**/healthz", (route) => route.fulfill({ json: { status: "ok" }, status: 200 }));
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
}

test.describe("WebGL Aurora Shader", () => {
  test("meets <2ms/frame cost on throttled mid-range mobile, caps at 30fps, shifts tier themes, and passes contrast on brightest frame", async ({
    page,
    context,
  }) => {
    await installApiMocks(page);

    // Instrument WebGL draw timing and frame capture on the page before load
    await page.addInitScript(() => {
      // Stabilize Battery Status API so tests don't pause if host laptop battery is <= 20%
      Object.defineProperty(navigator, "getBattery", {
        configurable: true,
        value: () =>
          Promise.resolve({
            charging: true,
            level: 0.9,
            addEventListener: () => {},
            removeEventListener: () => {},
          }),
      });

      interface AuroraProbe {
        drawCount: number;
        drawTimestamps: number[];
        cpuFrameCostsMs: number[];
        gpuSyncFrameCostsMs: number[];
        measureGpuSync: boolean;
        lastGl: WebGLRenderingContext | null;
      }

      const probe: AuroraProbe = {
        drawCount: 0,
        drawTimestamps: [],
        cpuFrameCostsMs: [],
        gpuSyncFrameCostsMs: [],
        measureGpuSync: false,
        lastGl: null,
      };
      (window as unknown as { __auroraProbe: AuroraProbe }).__auroraProbe = probe;

      // eslint-disable-next-line @typescript-eslint/unbound-method
      const origGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        contextId: string,
        options?: unknown,
      ) {
        const ctx = origGetContext.call(
          this,
          contextId,
          options as CanvasRenderingContext2DSettings,
        );
        if (
          ctx &&
          (contextId === "webgl" || contextId === "experimental-webgl") &&
          this.dataset.testid === "aurora-canvas"
        ) {
          probe.lastGl = ctx as WebGLRenderingContext;
        }
        return ctx;
      } as typeof HTMLCanvasElement.prototype.getContext;

      // eslint-disable-next-line @typescript-eslint/unbound-method
      const origDrawArrays = WebGLRenderingContext.prototype.drawArrays;
      WebGLRenderingContext.prototype.drawArrays = function (
        this: WebGLRenderingContext,
        mode: number,
        first: number,
        count: number,
      ) {
        if (this === probe.lastGl) {
          const t0 = performance.now();
          origDrawArrays.call(this, mode, first, count);
          const t1 = performance.now();
          probe.drawCount += 1;
          probe.drawTimestamps.push(t1);
          probe.cpuFrameCostsMs.push(t1 - t0);
          if (probe.measureGpuSync) {
            this.finish();
            const t2 = performance.now();
            probe.gpuSyncFrameCostsMs.push(t2 - t0);
          }
          return;
        }
        origDrawArrays.call(this, mode, first, count);
      };
    });

    // Mid-range phone profile: 390x844 viewport + 4x CPU throttle via CDP
    await page.setViewportSize({ width: 390, height: 844 });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

    await page.goto("/", { waitUntil: "networkidle" });

    const bg = page.getByTestId("aurora-background");
    const canvas = page.getByTestId("aurora-canvas");
    await expect(bg).toHaveAttribute("data-aurora-mode", "webgl");
    await expect(bg).toHaveAttribute("data-resolution-scale", "0.5");
    await expect(bg).toHaveAttribute("data-fps-cap", "30");
    await expect(bg).toHaveAttribute("data-paused", "false");

    const dims = await canvas.evaluate((el: HTMLCanvasElement) => ({
      width: el.width,
      height: el.height,
      clientWidth: el.clientWidth,
      clientHeight: el.clientHeight,
    }));
    expect(dims.width).toBe(Math.round(dims.clientWidth * 0.5));
    expect(dims.height).toBe(Math.round(dims.clientHeight * 0.5));

    // Reset probe counters after initial load settled, then record ~1.1s of steady 30fps frames
    await page.evaluate(() => {
      const p = (
        window as unknown as {
          __auroraProbe: {
            drawCount: number;
            drawTimestamps: number[];
            cpuFrameCostsMs: number[];
          };
        }
      ).__auroraProbe;
      p.drawCount = 0;
      p.drawTimestamps = [];
      p.cpuFrameCostsMs = [];
    });

    await page.waitForTimeout(1100);

    const cpuMetrics = await page.evaluate(() => {
      const p = (
        window as unknown as {
          __auroraProbe: {
            drawCount: number;
            drawTimestamps: number[];
            cpuFrameCostsMs: number[];
          };
        }
      ).__auroraProbe;
      const elapsedSec =
        p.drawTimestamps.length >= 2
          ? (p.drawTimestamps[p.drawTimestamps.length - 1] - p.drawTimestamps[0]) / 1000
          : 1;
      const fps = p.drawTimestamps.length >= 2 ? (p.drawTimestamps.length - 1) / elapsedSec : 0;
      const sorted = [...p.cpuFrameCostsMs].sort((a, b) => a - b);
      const mean = sorted.length > 0 ? sorted.reduce((acc, v) => acc + v, 0) / sorted.length : 0;
      const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
      const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
      return {
        drawCount: p.drawCount,
        fps: Number(fps.toFixed(2)),
        meanMs: Number(mean.toFixed(4)),
        p50Ms: Number(p50.toFixed(4)),
        p95Ms: Number(p95.toFixed(4)),
      };
    });

    // Also measure synchronous CPU+GPU frame cost via gl.finish() over 15 frames
    await page.evaluate(() => {
      const p = (
        window as unknown as {
          __auroraProbe: {
            measureGpuSync: boolean;
            gpuSyncFrameCostsMs: number[];
          };
        }
      ).__auroraProbe;
      p.gpuSyncFrameCostsMs = [];
      p.measureGpuSync = true;
    });
    await page.waitForTimeout(550);
    const gpuSyncMetrics = await page.evaluate(() => {
      const p = (
        window as unknown as {
          __auroraProbe: {
            measureGpuSync: boolean;
            gpuSyncFrameCostsMs: number[];
          };
        }
      ).__auroraProbe;
      p.measureGpuSync = false;
      const sorted = [...p.gpuSyncFrameCostsMs].sort((a, b) => a - b);
      const mean = sorted.length > 0 ? sorted.reduce((acc, v) => acc + v, 0) / sorted.length : 0;
      const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
      const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
      return {
        samples: sorted.length,
        meanMs: Number(mean.toFixed(4)),
        p50Ms: Number(p50.toFixed(4)),
        p95Ms: Number(p95.toFixed(4)),
      };
    });

    // Capture frames across all 4 tier themes and find brightest pixel for contrast verification
    const themes = ["default", "cache", "small", "large"] as const;
    const themeSnapshots: Array<{
      theme: string;
      meanRgb: [number, number, number];
      brightestRgb: [number, number, number];
      brightestLuma: number;
      contrastMuted: number;
      contrastPrimary: number;
      contrastAccent: number;
    }> = [];

    for (const theme of themes) {
      await page.evaluate((t) => {
        document.documentElement.dataset.tierTheme = t;
      }, theme);
      await page.waitForTimeout(450);

      const frameStats = await page.evaluate(() => {
        const p = (window as unknown as { __auroraProbe: { lastGl: WebGLRenderingContext | null } })
          .__auroraProbe;
        const gl = p.lastGl;
        if (!gl) return null;
        const w = gl.drawingBufferWidth;
        const h = gl.drawingBufferHeight;
        const buf = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let maxLuma = -1;
        let brightest: [number, number, number] = [0, 0, 0];

        const toLin = (v: number) => {
          const c = v / 255;
          return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        };

        const pxCount = w * h;
        for (let i = 0; i < buf.length; i += 4) {
          const r = buf[i];
          const g = buf[i + 1];
          const b = buf[i + 2];
          sumR += r;
          sumG += g;
          sumB += b;
          const luma = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
          if (luma > maxLuma) {
            maxLuma = luma;
            brightest = [r, g, b];
          }
        }

        return {
          meanRgb: [
            Number((sumR / pxCount).toFixed(1)),
            Number((sumG / pxCount).toFixed(1)),
            Number((sumB / pxCount).toFixed(1)),
          ] as [number, number, number],
          brightestRgb: brightest,
          brightestLuma: Number(maxLuma.toFixed(4)),
        };
      });

      expect(frameStats).not.toBeNull();
      if (frameStats) {
        const contrastPrimary = Number(
          contrastRatio("#f8fafc", frameStats.brightestRgb).toFixed(2),
        );
        const contrastMuted = Number(contrastRatio("#d6d1ee", frameStats.brightestRgb).toFixed(2));
        const contrastAccent = Number(contrastRatio("#c4b5fd", frameStats.brightestRgb).toFixed(2));
        themeSnapshots.push({
          theme,
          ...frameStats,
          contrastMuted,
          contrastPrimary,
          contrastAccent,
        });

        expect(contrastPrimary).toBeGreaterThanOrEqual(4.5);
        expect(contrastMuted).toBeGreaterThanOrEqual(4.5);
        expect(contrastAccent).toBeGreaterThanOrEqual(4.5);
      }
    }

    // Verify tier themes actually shift frame colors (default violet vs cache teal)
    const defaultSnap = themeSnapshots.find((s) => s.theme === "default");
    const cacheSnap = themeSnapshots.find((s) => s.theme === "cache");
    expect(defaultSnap).toBeDefined();
    expect(cacheSnap).toBeDefined();
    if (defaultSnap && cacheSnap) {
      const colorDelta =
        Math.abs(defaultSnap.meanRgb[0] - cacheSnap.meanRgb[0]) +
        Math.abs(defaultSnap.meanRgb[1] - cacheSnap.meanRgb[1]) +
        Math.abs(defaultSnap.meanRgb[2] - cacheSnap.meanRgb[2]);
      expect(colorDelta).toBeGreaterThan(2);
    }

    console.log(
      JSON.stringify(
        {
          profile: "mid-range-mobile (390x844 @ 0.5x = 195x422, 4x CPU throttle)",
          fpsCapped: cpuMetrics.fps,
          cpuFrameCostMs: {
            mean: cpuMetrics.meanMs,
            p50: cpuMetrics.p50Ms,
            p95: cpuMetrics.p95Ms,
          },
          gpuSyncFrameCostMs: {
            samples: gpuSyncMetrics.samples,
            mean: gpuSyncMetrics.meanMs,
            p50: gpuSyncMetrics.p50Ms,
            p95: gpuSyncMetrics.p95Ms,
          },
          themeSnapshots,
        },
        null,
        2,
      ),
    );

    // Real assertions on 30fps cap and <2ms frame cost
    expect(cpuMetrics.fps).toBeLessThanOrEqual(32);
    expect(cpuMetrics.fps).toBeGreaterThanOrEqual(20);
    expect(cpuMetrics.p95Ms).toBeLessThan(2.0);
    expect(gpuSyncMetrics.meanMs).toBeLessThan(2.0);

    // Verify power-saver pause stops drawArrays calls
    await page.evaluate(() => {
      document.documentElement.dataset.powerSaver = "true";
      window.dispatchEvent(new Event("llm-gateway:power-mode"));
    });
    await expect(bg).toHaveAttribute("data-paused", "true");
    await expect(bg).toHaveAttribute("data-pause-reason", "low-power");
    const countAtPause = await page.evaluate(
      () => (window as unknown as { __auroraProbe: { drawCount: number } }).__auroraProbe.drawCount,
    );
    await page.waitForTimeout(250);
    const countAfterPause = await page.evaluate(
      () => (window as unknown as { __auroraProbe: { drawCount: number } }).__auroraProbe.drawCount,
    );
    expect(countAfterPause).toBe(countAtPause);

    // Verify WebGL context loss falls back to CSS aurora and restoration recovers WebGL
    await page.evaluate(() => {
      delete document.documentElement.dataset.powerSaver;
      window.dispatchEvent(new Event("llm-gateway:power-mode"));
      const p = (window as unknown as { __auroraProbe: { lastGl: WebGLRenderingContext | null } })
        .__auroraProbe;
      const ext = p.lastGl?.getExtension("WEBGL_lose_context");
      (window as unknown as { __loseExt?: WEBGL_lose_context | null }).__loseExt = ext;
      ext?.loseContext();
    });
    await expect(bg).toHaveAttribute("data-aurora-mode", "css");
    await expect(bg).toHaveAttribute("data-fallback-reason", "context-lost");

    await page.evaluate(() => {
      (window as unknown as { __loseExt?: WEBGL_lose_context | null }).__loseExt?.restoreContext();
    });
    await expect(bg).toHaveAttribute("data-aurora-mode", "webgl");
    await expect(bg).toHaveAttribute("data-fallback-reason", "none");

    // Verify reduced motion falls back to static CSS aurora
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(bg).toHaveAttribute("data-aurora-mode", "css");
    await expect(bg).toHaveAttribute("data-fallback-reason", "reduced-motion");
    await expect(bg).toHaveAttribute("data-paused", "true");
  });
});
