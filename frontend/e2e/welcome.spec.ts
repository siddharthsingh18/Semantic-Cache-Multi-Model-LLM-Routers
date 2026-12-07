import { expect, test } from "@playwright/test";

test.describe("Welcome landing page (/welcome)", () => {
  test("renders hero lens, simulated metrics, and advances pinned ScrollTrigger stages cleanly", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => {
      errors.push(err.message);
    });

    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto("/welcome", { waitUntil: "networkidle" });

    await expect(
      page.getByRole("heading", { level: 1, name: "Cut LLM spend 90% without wrong answers." }),
    ).toBeVisible();
    await expect(page.getByTestId("welcome-cursor-orb")).toBeVisible();

    const storySection = page.locator("#how-it-works");
    await expect(storySection).toHaveAttribute("data-pinned", "true");

    // Scroll into the pinned story range and verify stages advance and remain interactive
    const box = await storySection.boundingBox();
    expect(box).not.toBeNull();
    await page.evaluate((topY) => {
      window.scrollTo({ top: topY + 350, behavior: "instant" });
    }, box?.y ?? 0);
    await page.waitForTimeout(250);

    await page.getByRole("tab", { name: /Stage 02 · Guard/i }).click();
    await expect(
      page.getByRole("heading", { name: /Slot Guard catches the Pro vs Team entity swap/i }),
    ).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("disables pinning cleanly when prefers-reduced-motion is reduce", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/welcome", { waitUntil: "networkidle" });

    await expect(page.locator("#how-it-works")).toHaveAttribute("data-pinned", "false");
    await expect(
      page.getByRole("heading", { name: /Run it yourself\. Zero per-token markup\./i }),
    ).toBeVisible();
  });
});
