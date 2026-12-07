import { expect, type Page, test } from "@playwright/test";

const MOCK_STATS_A = {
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

const MOCK_STATS_B = {
  ...MOCK_STATS_A,
  n: 342,
  cost: 0.58,
  baseline: 5.95,
  savings: 0.9025,
  hit_rate: 0.89,
  blocked: 19,
  split: { cache: 304, small: 22, large: 16 },
};

async function installMocks(page: Page) {
  await page.route("**/healthz", (route) => route.fulfill({ json: { status: "ok" }, status: 200 }));
  await page.route("**/api/stats", (route) => route.fulfill({ json: MOCK_STATS_A, status: 200 }));
  await page.route("**/api/log", (route) => route.fulfill({ json: [], status: 200 }));
  await page.route("**/api/examples", (route) =>
    route.fulfill({
      json: ["What is the price of the Pro plan?", "How does slot guard work?"],
      status: 200,
    }),
  );
}

test.describe("Micro-interactions across /design, /ask, /, and /settings", () => {
  test("verifies tokens (150ms tap / 300ms change), full component state matrix on /design, magnetic pull, chip pill, odometer roll, input shake & toast swipe", async ({
    page,
  }) => {
    await installMocks(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/design", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Component Kit & States" })).toBeVisible();

    const tokens = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return {
        tap: style.getPropertyValue("--duration-tap").trim(),
        change: style.getPropertyValue("--duration-change").trim(),
      };
    });
    expect([".15s", "0.15s", "150ms"]).toContain(tokens.tap);
    expect([".3s", "0.3s", "300ms"]).toContain(tokens.change);

    // Every interactive element state group is rendered on /design
    await expect(
      page.getByRole("heading", {
        name: "Button States (default, hover, pressed, focus, disabled, loading)",
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: "Inputs & TextArea (default, hover, pressed, focus, disabled, loading, invalid)",
      }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Hover" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Pressed" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Focus" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Disabled" }).first()).toBeDisabled();
    await expect(page.getByRole("button", { name: "Loading" }).first()).toHaveAttribute(
      "aria-busy",
      "true",
    );

    // Desktop magnetic pull <= 6 px toward cursor and resets on leave (nth(1) is Button primary Default after pressable GlassCard Default)
    const primaryBtn = page.getByRole("button", { name: "Default" }).nth(1);
    await primaryBtn.scrollIntoViewIfNeeded();
    const box = await primaryBtn.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width - 14, box.y + box.height / 2);
      const pulled = await primaryBtn.evaluate((el) => ({
        mx: parseFloat(el.style.getPropertyValue("--mag-x") || "0"),
        my: parseFloat(el.style.getPropertyValue("--mag-y") || "0"),
      }));
      expect(Math.hypot(pulled.mx, pulled.my)).toBeGreaterThan(0);
      expect(Math.hypot(pulled.mx, pulled.my)).toBeLessThanOrEqual(6.05);

      await page.mouse.move(0, 0);
      const reset = await primaryBtn.evaluate((el) => el.style.getPropertyValue("--mag-x"));
      expect(reset).toBe("0px");
    }

    // Send -> Stop SVG morph with progress ring
    const sendStop = page.getByRole("button", { name: "Send prompt" }).first();
    await sendStop.scrollIntoViewIfNeeded();
    await sendStop.click();
    const runningBtn = page.getByRole("button", { name: "Stop" }).first();
    await expect(runningBtn).toHaveAttribute("aria-busy", "true");
    await expect(runningBtn.locator("circle")).toHaveCount(2);
    await runningBtn.click();
    await expect(page.getByRole("button", { name: "Send prompt" }).first()).toBeVisible();

    // Sliding selection pill on ChipGroup
    const chipGroup = page.getByRole("group", { name: "Design sample chips" });
    const pill = chipGroup.locator("span[aria-hidden='true']").first();
    const beforePill = await pill.evaluate((el) => getComputedStyle(el).transform);
    await chipGroup.getByRole("button", { name: "SSO + 150 GB" }).click();
    await page.waitForTimeout(350);
    const afterPill = await pill.evaluate((el) => getComputedStyle(el).transform);
    expect(afterPill).not.toBe(beforePill);

    // Input focus glow + invalid 4 px shake on empty Validate
    const testInput = page.getByLabel("Interactive validation test input");
    await page.getByRole("button", { name: "Validate" }).click();
    await expect(testInput).toHaveAttribute("aria-invalid", "true");

    // Odometer counter rolls digit attributes on increment
    const odo = page.getByTestId("design-odometer");
    await expect(odo).toContainText("342");
    await page.getByRole("button", { name: "+17 requests" }).click();
    await expect(odo).toContainText("359");
    const digits = await odo
      .locator("[data-digit]")
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-digit")));
    expect(digits).toEqual(["3", "5", "9"]);

    // Swipe Toast away
    const toast = page.getByRole("status").filter({ hasText: "Replay complete" });
    await toast.scrollIntoViewIfNeeded();
    const tBox = await toast.boundingBox();
    expect(tBox).not.toBeNull();
    if (tBox) {
      await page.mouse.move(tBox.x + 40, tBox.y + tBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(tBox.x + 170, tBox.y + tBox.height / 2, { steps: 6 });
      await page.mouse.up();
    }
    await expect(toast).toHaveCount(0);
  });

  test("Odometer counters update live across polls on / and Send->Stop aborts in-flight /api/ask", async ({
    page,
  }) => {
    let pollCount = 0;
    await page.route("**/healthz", (route) =>
      route.fulfill({ json: { status: "ok" }, status: 200 }),
    );
    await page.route("**/api/stats", (route) => {
      pollCount += 1;
      return route.fulfill({ json: pollCount === 1 ? MOCK_STATS_A : MOCK_STATS_B, status: 200 });
    });
    await page.route("**/api/log", (route) => route.fulfill({ json: [], status: 200 }));
    await page.route("**/api/examples", (route) => route.fulfill({ json: [], status: 200 }));
    let releaseAsk = () => {};
    await page.route("**/api/ask", async (route) => {
      await new Promise<void>((resolve) => {
        releaseAsk = resolve;
      });
      await route.fulfill({ json: { error: "late" }, status: 500 }).catch(() => {});
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("hero-saved")).toContainText("$4.70");

    // Wait for 2s poll to deliver updated stats -> counters roll smoothly to $5.37
    await expect(page.getByTestId("hero-saved")).toContainText("$5.37", { timeout: 6000 });

    // Ask page Send -> Stop morph aborts request cleanly
    await page.locator("nav").getByRole("link", { name: "Ask", exact: true }).click();
    await page.getByLabel("Prompt").fill("Explain slot guard");
    await page.getByRole("button", { name: "Send prompt" }).click();

    const stopBtn = page.getByRole("button", { name: "Stop" });
    await expect(stopBtn).toBeVisible();
    await stopBtn.click();
    releaseAsk();
    await expect(page.getByText("Request cancelled.")).toBeVisible();
  });

  test("Haptics setting controls navigator.vibrate(10) on mobile coarse pointer and Settings validates invalid tenant ID", async ({
    page,
  }) => {
    await installMocks(page);
    await page.addInitScript(() => {
      const calls: number[] = [];
      Object.defineProperty(navigator, "vibrate", {
        configurable: true,
        writable: true,
        value: (pattern: number) => {
          calls.push(pattern);
          return true;
        },
      });
      (window as unknown as { __vibrateCalls: number[] }).__vibrateCalls = calls;
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // Chromium Playwright on macOS sets availablePointerTypes=2/4 via config or device; force coarse query match if needed
    await page.addInitScript(() => {
      const origMatch = window.matchMedia.bind(window);
      window.matchMedia = (q: string) => {
        const mql = origMatch(q);
        if (q.includes("pointer: coarse")) {
          return Object.create(mql, {
            matches: { value: true },
            media: { value: q },
          }) as MediaQueryList;
        }
        return mql;
      };
    });

    await page.goto("/settings", { waitUntil: "domcontentloaded" });
    const hapticsSwitch = page.getByRole("switch", { name: "Haptic feedback on mobile" });
    await expect(hapticsSwitch).toHaveAttribute("aria-checked", "false");

    // Off initially -> tapping Save with invalid tenant shakes input without vibrating
    await page.getByLabel(/Tenant ID/i).fill("bad tenant!");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByLabel(/Tenant ID/i)).toHaveAttribute("aria-invalid", "true");

    let vibrates = await page.evaluate(
      () => (window as unknown as { __vibrateCalls: number[] }).__vibrateCalls,
    );
    expect(vibrates).toHaveLength(0);

    // Enable haptics -> subsequent key actions vibrate(10)
    await hapticsSwitch.click();
    await expect(hapticsSwitch).toHaveAttribute("aria-checked", "true");
    await page.getByLabel(/Tenant ID/i).fill("acme-prod");
    await page.getByRole("button", { name: "Save" }).click();

    vibrates = await page.evaluate(
      () => (window as unknown as { __vibrateCalls: number[] }).__vibrateCalls,
    );
    expect(vibrates).toContain(10);
  });
});
