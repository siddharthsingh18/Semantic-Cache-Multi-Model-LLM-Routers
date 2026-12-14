import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("Static /welcome landing page", () => {
  test("passes axe accessibility, discloses simulated benchmark figures, and toggles FAQ", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/welcome", { waitUntil: "networkidle" });

    await expect(page.getByRole("heading", { level: 1 })).toContainText("Cut model spend 89%");
    await expect(page.locator("#welcome-lens-canvas")).toBeVisible();
    await expect(page.getByText(/Simulated metrics/i)).toBeVisible();
    await expect(page.getByRole("cell", { name: "$0.57" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "1,167" })).toBeVisible();

    const axeResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(axeResults.violations).toEqual([]);

    const faqBtn = page.getByRole("button", { name: /Slot Guard prevent wrong cache hits/i });
    await expect(faqBtn).toHaveAttribute("aria-expanded", "false");
    await faqBtn.click();
    await expect(faqBtn).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#faq-a1")).toBeVisible();
  });

  test("has zero horizontal scroll across 320, 390, 768, 1440 px and honours reduced motion", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/welcome", { waitUntil: "networkidle" });

      const metrics = await page.evaluate(() => {
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        const smallTargets: string[] = [];
        document.querySelectorAll<HTMLElement>("a[href], button:not([disabled])").forEach((el) => {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return;
          if (rect.height < 43.5) {
            smallTargets.push(`${el.tagName}:${el.textContent?.trim()}:${Math.round(rect.height)}`);
          }
        });
        const animName = getComputedStyle(
          document.querySelector(".streamCache") as Element,
        ).animationName;
        return { overflow, smallTargets, animName };
      });

      expect(metrics.overflow, `horizontal overflow at ${String(width)}px`).toBeLessThanOrEqual(0);
      expect(metrics.smallTargets, `touch target height at ${String(width)}px`).toEqual([]);
      expect(metrics.animName).toBe("none");
    }
  });
});
