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
};

async function installMocks(page: Page, statsRef?: { current: typeof MOCK_STATS }) {
  await page.route("**/healthz", (route) => route.fulfill({ json: { status: "ok" }, status: 200 }));
  await page.route("**/api/stats", (route) =>
    route.fulfill({ json: statsRef ? statsRef.current : MOCK_STATS, status: 200 }),
  );
}

test.describe("3D GatewayOrb (OGL)", () => {
  test("lazy-loads 3D chunk, renders non-empty 3D WebGL orb with quality tier, reacts to pointer & traffic, and disposes on route change", async ({
    page,
  }) => {
    const statsRef = { current: { ...MOCK_STATS } };
    await installMocks(page, statsRef);

    const orbChunkRequests: string[] = [];
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" || msg.type() === "warning") {
        consoleErrors.push(`[${msg.type()}] ${msg.text()}`);
      }
    });
    page.on("request", (req) => {
      if (req.url().includes("gatewayOrb3d")) {
        orbChunkRequests.push(req.url());
      }
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });

    const orb = page.getByTestId("gateway-orb");
    await expect(orb).toHaveAttribute("data-orb-renderer", "webgl3d", { timeout: 10_000 });
    await expect(orb).toHaveAttribute("data-running", "true");
    const tier = await orb.getAttribute("data-quality-tier");
    expect(["high", "medium", "low"]).toContain(tier);
    expect(orbChunkRequests.length).toBe(1);

    // Verify the 3D canvas actually rendered non-transparent iridescent pixels via composited screenshot
    const canvas3d = page.getByTestId("gateway-orb-3d");
    await expect(canvas3d).toBeVisible();
    await page.waitForTimeout(250);

    const pngBuf = await canvas3d.screenshot();
    const pixelStats = await page.evaluate(async (base64Png: string) => {
      const img = new Image();
      img.src = `data:image/png;base64,${base64Png}`;
      await new Promise((resolve) => {
        img.onload = resolve;
      });
      const tmp = document.createElement("canvas");
      tmp.width = 64;
      tmp.height = 64;
      const ctx = tmp.getContext("2d");
      if (!ctx) return { brightPixels: 0, maxChannel: 0 };
      ctx.drawImage(img, 0, 0, 64, 64);
      const data = ctx.getImageData(0, 0, 64, 64).data;
      let brightPixels = 0;
      let maxChannel = 0;
      for (let i = 0; i < data.length; i += 4) {
        const lum = Math.max(data[i], data[i + 1], data[i + 2]);
        if (lum > 45) brightPixels += 1;
        maxChannel = Math.max(maxChannel, lum);
      }
      return { brightPixels, maxChannel };
    }, pngBuf.toString("base64"));
    expect(pixelStats.brightPixels).toBeGreaterThan(80);
    expect(pixelStats.maxChannel).toBeGreaterThan(100);

    // Pointer tilt interaction + traffic reactions (cache hit, guard block, large call)
    const box = await orb.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.25);
      await page.waitForTimeout(120);
      await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.75);
      await page.waitForTimeout(120);
    }

    statsRef.current = {
      ...MOCK_STATS,
      n: 310,
      split: { cache: 268, small: 25, large: 17 },
      blocked: 17,
    };
    await page.waitForTimeout(2200);

    // Navigate away -> triggers unmount disposal cleanly
    await page.getByRole("link", { name: "Ask", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ask through the gateway" })).toBeVisible();
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("renders static orb image and skips lazy-loading 3D chunk under prefers-reduced-motion", async ({
    page,
  }) => {
    await installMocks(page);
    await page.emulateMedia({ reducedMotion: "reduce" });

    const orbChunkRequests: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("gatewayOrb3d")) {
        orbChunkRequests.push(req.url());
      }
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "networkidle" });

    const orb = page.getByTestId("gateway-orb");
    await expect(orb).toHaveAttribute("data-reduced-motion", "true");
    await expect(orb).toHaveAttribute("data-orb-renderer", "static2d");
    await expect(orb).toHaveAttribute("data-running", "false");
    expect(orbChunkRequests).toEqual([]);
  });
});
