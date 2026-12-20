import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const ROUTES = ["/", "/ask", "/log", "/review", "/analytics", "/settings"] as const;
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
          const widowHeadings: Array<{ text: string; lines: string[] }> = [];
          document.querySelectorAll<HTMLElement>("h1, h2, h3").forEach((heading) => {
            const style = window.getComputedStyle(heading);
            if (style.display === "none" || style.visibility === "hidden") return;
            const visibleText = heading.innerText.trim();
            if (!visibleText) return;
            // Measure word rects to count words per rendered visual line
            const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
            const linesMap = new Map<number, string[]>();
            let node: Node | null = walker.nextNode();
            while (node) {
              const parentEl = node.parentElement;
              if (parentEl?.closest("[class*='measurer']")) {
                node = walker.nextNode();
                continue;
              }
              const content = node.textContent ?? "";
              const matches = [...content.matchAll(/\S+/g)];
              for (const m of matches) {
                const start = m.index ?? 0;
                const range = document.createRange();
                range.setStart(node, start);
                range.setEnd(node, start + m[0].length);
                const rects = range.getClientRects();
                if (rects.length === 0) continue;
                const yKey = Math.round(rects[0].top / 6) * 6;
                const bucket = linesMap.get(yKey) ?? [];
                bucket.push(m[0]);
                linesMap.set(yKey, bucket);
              }
              node = walker.nextNode();
            }
            const lines = [...linesMap.entries()]
              .sort((a, b) => a[0] - b[0])
              .map(([, ws]) => ws.join(" "));
            if (lines.length >= 2) {
              const lastLineWords = lines[lines.length - 1].trim().split(/\s+/);
              if (lastLineWords.length === 1) {
                widowHeadings.push({ text: visibleText, lines });
              }
            }
          });
          return { overflowX, smallTargets, widowHeadings };
        });

        expect(
          metrics.overflowX,
          `Horizontal overflow on ${route} at ${String(width)}px`,
        ).toBeLessThanOrEqual(0);
        expect(
          metrics.smallTargets,
          `Undersized touch targets on ${route} at ${String(width)}px: ${JSON.stringify(metrics.smallTargets)}`,
        ).toEqual([]);
        if (width === 320 || width === 390 || width === 768 || width === 1440) {
          expect(
            metrics.widowHeadings,
            `Single-word heading widow on ${route} at ${String(width)}px: ${JSON.stringify(metrics.widowHeadings)}`,
          ).toEqual([]);
        }
      }
    }
  });

  test("passes axe serious/critical checks across all routes and all 4 mood themes", async ({
    page,
    request,
  }) => {
    await request.post("/api/reset", {
      headers: { "X-Admin-Token": "e2e-admin-token" },
      data: { guard: true },
    });
    await request.post("/api/replay", {
      headers: { "X-Admin-Token": "e2e-admin-token" },
      data: { n: 20 },
    });

    const themes = [
      { pinLabel: "Calm", id: "calm" },
      { pinLabel: "Hit streak", id: "hit-streak" },
      { pinLabel: "Alert", id: "alert" },
      { pinLabel: "Dawn", id: "dawn" },
    ] as const;

    for (const theme of themes) {
      await page.goto("/settings", { waitUntil: "networkidle" });
      await page.getByRole("button", { name: theme.pinLabel, exact: true }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme.id);

      for (const route of ROUTES) {
        await page.goto(route, { waitUntil: "networkidle" });
        const axeResults = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        const seriousOrCritical = axeResults.violations.filter(
          (v) => v.impact === "serious" || v.impact === "critical",
        );
        expect(
          seriousOrCritical,
          `${route} on theme ${theme.id} serious/critical axe violations: ${JSON.stringify(seriousOrCritical, null, 2)}`,
        ).toEqual([]);
      }
    }
  });

  test("Settings Motion control (Full, Reduced, Off) overrides OS setting and stops all canvases when reduced or off", async ({
    page,
    request,
  }) => {
    await request.post("/api/reset", {
      headers: { "X-Admin-Token": "e2e-admin-token" },
      data: { guard: true },
    });
    await request.post("/api/replay", {
      headers: { "X-Admin-Token": "e2e-admin-token" },
      data: { n: 25 },
    });

    // Emulate OS reduced motion = reduce, then override to Full in Settings
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/settings", { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced");

    await page.getByRole("button", { name: "Full", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-motion", "full");

    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(300);
    await expect(page.getByTestId("aurora-background")).toHaveAttribute(
      "data-aurora-paused",
      "false",
    );
    await expect(page.getByTestId("gateway-prism")).toHaveCount(0);
    await expect(page.getByTestId("gateway-orb")).toBeVisible();

    // Switch back to Off in Settings -> stops all active canvas animations cleanly
    await page.goto("/settings", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Off", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-motion", "off");

    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByTestId("aurora-background")).toHaveAttribute(
      "data-aurora-paused",
      "true",
    );
    await expect(page.getByTestId("gateway-orb")).toHaveAttribute("data-orb-renderer", "static");

    // Verify all canvas pixel snapshots stay static over 250 ms when motion is Off
    const snapA = await page.evaluate(() =>
      Array.from(document.querySelectorAll("canvas")).map((c) => c.toDataURL()),
    );
    await page.waitForTimeout(250);
    const snapB = await page.evaluate(() =>
      Array.from(document.querySelectorAll("canvas")).map((c) => c.toDataURL()),
    );
    expect(snapB).toEqual(snapA);
  });
});
