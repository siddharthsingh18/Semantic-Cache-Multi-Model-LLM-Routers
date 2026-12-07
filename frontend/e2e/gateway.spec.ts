import { expect, test } from "@playwright/test";
import { type LiveStackHandle, startLiveGatewayStack } from "./liveServer";

let stack: LiveStackHandle | null = null;

test.describe("Real backend simulated-mode E2E flow", () => {
  test.beforeAll(async () => {
    stack = await startLiveGatewayStack();
  });

  test.afterAll(async () => {
    if (stack) {
      await stack.stop();
    }
  });

  test("asks question, hits cache on repeat, blocks Pro vs Team near-miss with guard, replays 300 with chart updates, and resets", async ({
    page,
  }) => {
    if (!stack) throw new Error("Live backend stack was not initialized");
    const { baseUrl, adminToken } = stack;

    // 1. Configure Admin Token in /settings & ensure clean gateway reset
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${baseUrl}/settings`, { waitUntil: "networkidle" });
    await page.getByPlaceholder("GATEWAY_ADMIN_TOKEN").fill(adminToken);
    await page.getByRole("button", { name: "Save in memory" }).click();
    await expect(page.getByText("Credentials updated in memory")).toBeVisible();

    await page.getByRole("button", { name: "Reset gateway" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByText("Reset done")).toBeVisible();

    // 2. Navigate to /ask -> miss, cache hit on repeat, guard block on Pro vs Team near-miss
    await page.getByRole("link", { name: "Ask" }).click();
    await expect(page.getByRole("heading", { name: "Ask through the gateway" })).toBeVisible();

    const promptBox = page.getByRole("textbox", { name: "Prompt" });
    const submitBtn = page.getByRole("button", { name: /Begin/i });

    // First ask: Pro cost (cache miss)
    await promptBox.fill("How much does Pro cost per month?");
    await submitBtn.click();
    const trace = page.getByLabel("Gateway decision trace");
    await expect(trace.getByText("1 · Cache")).toBeVisible();
    await expect(trace.getByText("HIT", { exact: true })).toHaveCount(0);
    await expect(trace.getByText("2 · Router")).toBeVisible();

    // Repeat ask: Pro cost -> Cache HIT
    await promptBox.fill("How much does Pro cost per month?");
    await submitBtn.click();
    await expect(trace.getByText("HIT", { exact: true })).toBeVisible();
    await expect(trace.getByText("1 · Cache")).toBeVisible();

    // Near-miss ask: Team cost -> Blocked by slot guard
    await promptBox.fill("How much does Team cost per month?");
    await submitBtn.click();
    await expect(trace.getByText("2 · Slot guard")).toBeVisible();
    await expect(trace.getByText("blocked near-miss")).toBeVisible();

    // 3. Navigate to Overview (/), click Replay 300, verify charts update
    await page.getByRole("link", { name: "Overview" }).click();
    await expect(page.getByTestId("hero-saved")).toBeVisible();

    await page
      .getByRole("button", { name: /Replay 300/i })
      .first()
      .click();
    await expect(page.getByText("Replay complete")).toBeVisible({ timeout: 25_000 });

    await expect(page.getByTestId("donut-centre-value")).toHaveText(/\d{3}/);
    await expect(page.getByTestId("cost-chart-readout")).toContainText("Gateway $");
    await expect(page.getByTestId("cost-chart-readout")).toContainText("Always-large $");
    await expect(page.getByTestId("latency-p50-marker")).toContainText("p50");
    await expect(page.getByTestId("latency-p95-marker")).toContainText("p95");

    // Charts rendered live SVG paths / bars
    await expect(page.locator('svg[role="img"] path').first()).toBeVisible();

    // 4. Reset from Overview -> returns to clean EmptyState
    await page.getByRole("button", { name: /Reset Clear cache/i }).click();
    await expect(page.getByRole("heading", { name: "No gateway traffic yet" })).toBeVisible({
      timeout: 10_000,
    });
  });
});
