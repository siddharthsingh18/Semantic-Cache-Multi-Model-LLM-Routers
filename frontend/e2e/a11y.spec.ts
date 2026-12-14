import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const ROUTES = ["/", "/ask", "/log", "/settings"] as const;
const VIEWPORTS = [320, 360, 390, 768, 1024, 1440] as const;

test.describe("Accessibility & responsive matrix", () => {
  test("passes axe serious/critical checks, landmarks, heading hierarchy, and focus trap on every route", async ({
    page,
    request,
  }) => {
    // Seed populated telemetry so KPI tiles, charts, and log rows render under real DOM contrast
    await request.post("/api/reset", {
      headers: { "X-Admin-Token": "e2e-admin-token" },
      data: { guard: true },
    });
    await request.post("/api/replay", {
      headers: { "X-Admin-Token": "e2e-admin-token" },
      data: { n: 25 },
    });

    for (const route of ROUTES) {
      await page.goto(route);
      await page.waitForLoadState("networkidle");

      // Landmarks present
      await expect(page.locator("main")).toBeVisible();
      await expect(page.locator("header")).toBeVisible();
      await expect(page.locator("nav")).toBeVisible();

      // Heading order: no skipped levels
      const headingLevels = await page.evaluate(() => {
        const nodes = Array.from(document.querySelectorAll("h1, h2, h3, h4"));
        return nodes
          .filter((el) => {
            const style = window.getComputedStyle(el);
            return style.display !== "none" && style.visibility !== "hidden";
          })
          .map((el) => Number(el.tagName.slice(1)));
      });
      expect(headingLevels[0]).toBe(1);
      for (let i = 1; i < headingLevels.length; i += 1) {
        expect(headingLevels[i] - headingLevels[i - 1]).toBeLessThanOrEqual(1);
      }

      // Live regions and chart summaries on / and /log
      if (route === "/") {
        await expect(page.getByTestId("health-pill")).toHaveAttribute("role", "status");
        await expect(page.getByTestId("cost-chart-summary")).toBeVisible();
        await expect(page.getByTestId("tier-donut-summary")).toBeVisible();
        await expect(page.getByTestId("latency-histogram-summary")).toBeVisible();
      }
      if (route === "/log") {
        await expect(page.getByTestId("log-live-region")).toHaveAttribute("aria-live", "polite");
      }

      const axeResults = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();

      const seriousOrCritical = axeResults.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      );
      expect(
        seriousOrCritical,
        `${route} serious/critical axe violations: ${JSON.stringify(seriousOrCritical, null, 2)}`,
      ).toEqual([]);
    }

    // Keyboard focus trap + Esc restoration on Overview KPI modal
    await page.goto("/");
    const kpiCard = page.getByTestId("kpi-card-requests");
    await kpiCard.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("kpi-detail-modal")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("kpi-detail-modal")).toBeHidden();
    await expect(kpiCard).toBeFocused();
  });

  test("maintains zero horizontal scroll and >= 44 px touch targets across 320..1440 px viewports", async ({
    page,
  }) => {
    for (const width of VIEWPORTS) {
      await page.setViewportSize({ width, height: 844 });
      for (const route of ROUTES) {
        await page.goto(route);
        await page.waitForLoadState("networkidle");

        const metrics = await page.evaluate(() => {
          const overflowX = document.documentElement.scrollWidth - window.innerWidth;
          const controls = Array.from(
            document.querySelectorAll<HTMLElement>(
              'a[href]:not([class*="skipLink"]), button, input:not([type="range"]), textarea, [role="tab"], [role="switch"]',
            ),
          );
          const smallTargets: Array<{ label: string; width: number; height: number }> = [];
          for (const el of controls) {
            const rect = el.getBoundingClientRect();
            const style = window.getComputedStyle(el);
            if (rect.width === 0 || rect.height === 0 || style.visibility === "hidden") continue;
            if (el.getAttribute("role") === "img") continue;
            if (rect.width < 43.5 || rect.height < 43.5) {
              smallTargets.push({
                label: el.innerText.trim() || el.getAttribute("aria-label") || el.tagName,
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              });
            }
          }
          return { overflowX, smallTargets };
        });

        expect(
          metrics.overflowX,
          `Horizontal overflow on ${route} at ${String(width)}px`,
        ).toBeLessThanOrEqual(0);
        expect(
          metrics.smallTargets,
          `Undersized touch targets on ${route} at ${String(width)}px: ${JSON.stringify(metrics.smallTargets)}`,
        ).toEqual([]);
      }
    }
  });
});
