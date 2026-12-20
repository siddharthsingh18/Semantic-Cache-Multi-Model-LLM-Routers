import { expect, test } from "@playwright/test";

test.describe("Real backend simulated E2E flow", () => {
  test("asks, hits cache on repeat, blocks Pro vs Team near-miss, replays 300, updates charts, and resets", async ({
    page,
  }) => {
    // 1. Authenticate admin session in-memory via /settings
    await page.goto("/settings");
    await page.getByLabel(/Admin Token/i).fill("e2e-admin-token");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/Credentials updated/i)).toBeVisible();

    // 2. Navigate to / and reset cleanly
    await page.getByRole("link", { name: "Overview" }).click();
    await expect(
      page.getByRole("heading", { name: /Spend less\. Answer cleanly\./i }),
    ).toBeVisible();
    const resetChip = page.getByRole("button", { name: "Reset", exact: true });
    if (await resetChip.isVisible().catch(() => false)) {
      await resetChip.click();
      await expect(page.getByText("No traffic recorded")).toBeVisible();
    }

    // 3. /ask -> Pro pricing question (cache miss) -> repeat (cache hit) -> Team near-miss (slot guard block)
    await page.getByRole("link", { name: "Ask" }).click();
    const promptInput = page.getByLabel("Prompt");
    const sendBtn = page.getByRole("button", { name: "Send prompt" });

    await promptInput.fill("How many API calls per day on Pro?");
    await sendBtn.click();
    await expect(page.getByTestId("decision-trace")).toBeVisible();
    await expect(page.getByTestId("decision-trace")).not.toContainText("Cache hit");

    // Repeat identical prompt -> semantic cache hit
    await sendBtn.click();
    await expect(page.getByTestId("decision-trace")).toContainText("Cache hit");

    // Near-miss entity swap Pro -> Team -> blocked by slot guard
    await promptInput.fill("How many API calls per day on Team?");
    await sendBtn.click();
    await expect(page.getByTestId("decision-trace")).toContainText("Slot guard blocked");

    // 4. Back to Overview -> charts reflect live counts -> Replay 300 updates savings & charts
    await page.getByRole("link", { name: "Overview" }).click();
    await expect(page.getByTestId("cost-chart-summary")).toBeVisible();

    await page.getByRole("button", { name: "Replay 300" }).click();
    await expect(page.getByText("Replay complete")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("tier-donut-summary")).toContainText(/303 total|300 total/);
    await expect(page.getByTestId("kpi-requests")).toHaveText(/303|300/);

    // 5. Reset clears dashboard back to empty state
    await page.getByRole("button", { name: "Reset" }).click();
    await expect(page.getByText("No traffic recorded")).toBeVisible({ timeout: 10_000 });
  });
});
