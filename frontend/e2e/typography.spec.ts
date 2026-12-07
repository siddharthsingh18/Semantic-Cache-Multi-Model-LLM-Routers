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

const MOCK_LOG = [
  {
    question: "What is the price of the Pro plan?",
    qid: "q1",
    difficulty: "easy",
    ts: 1700000001,
    response_id: "r-cache",
    cache_entry_id: "e1",
    tenant_id: "default",
    model: "cache",
    provider_model: null,
    finish_reason: "stop",
    answer: "Pro is $20/mo.",
    correct: true,
    cost_usd: 0,
    baseline_cost_usd: 0.004,
    baseline_cost_estimated: false,
    tokens_estimated: false,
    latency_ms: 4,
    input_tokens: 0,
    output_tokens: 20,
    cache_hit: true,
    wrong_cache_hit: false,
    attempts: [],
    cache_similarity: 0.96,
    cache_reason: "hit",
    cached_from: "Pro plan pricing?",
  },
];

async function installMocks(page: Page) {
  await page.route("**/healthz", (route) => route.fulfill({ json: { status: "ok" }, status: 200 }));
  await page.route("**/api/stats", (route) => route.fulfill({ json: MOCK_STATS, status: 200 }));
  await page.route("**/api/log", (route) => route.fulfill({ json: MOCK_LOG, status: 200 }));
  await page.route("**/api/examples", (route) =>
    route.fulfill({ json: ["What is the price of the Pro plan?"], status: 200 }),
  );
}

const ROUTES = ["/", "/ask", "/log", "/settings", "/design", "/welcome"] as const;
const WIDTHS = [320, 390, 768, 1440] as const;

test.describe("Typography, baseline rhythm, variable font axes, and widow check", () => {
  test("has zero widows in headings across 320, 390, 768, and 1440 px and verifies variable font + 4px baseline", async ({
    page,
  }) => {
    await installMocks(page);

    const widowsFound: Array<{ route: string; width: number; text: string; lineCount: number }> =
      [];
    const rhythmViolations: Array<{
      route: string;
      width: number;
      tag: string;
      text: string;
      lineHeightPx: number;
    }> = [];

    for (const route of ROUTES) {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(route, { waitUntil: "networkidle" });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(250);

        const report = await page.evaluate(() => {
          const frauncesLoaded = Array.from(document.fonts).some(
            (f) => f.family.includes("Fraunces Variable") && f.status === "loaded",
          );

          const widows: Array<{ text: string; lineCount: number }> = [];
          const badRhythm: Array<{ tag: string; text: string; lineHeightPx: number }> = [];
          const wrapIssues: Array<{ tag: string; textWrap: string }> = [];

          const headings = document.querySelectorAll<HTMLElement>("h1, h2, h3, h4");
          for (const heading of headings) {
            const rect = heading.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            const style = getComputedStyle(heading);
            if (style.visibility === "hidden" || style.display === "none") continue;
            if (heading.className.includes("srOnly")) continue;

            if (style.textWrap !== "balance") {
              wrapIssues.push({ tag: heading.tagName, textWrap: style.textWrap });
            }

            const lh = Number.parseFloat(style.lineHeight);
            if (Number.isFinite(lh) && Math.round(lh) % 4 !== 0) {
              badRhythm.push({
                tag: heading.tagName,
                text: heading.textContent.trim().slice(0, 40),
                lineHeightPx: lh,
              });
            }

            // Measure each word's visual Y position across all text nodes in the heading
            const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
            const wordTops: Array<{ word: string; top: number }> = [];
            let node = walker.nextNode();
            while (node) {
              const txt = node.textContent ?? "";
              const regex = /\S+/g;
              let match = regex.exec(txt);
              while (match) {
                const range = document.createRange();
                range.setStart(node, match.index);
                range.setEnd(node, match.index + match[0].length);
                const rects = range.getClientRects();
                const firstRect = rects.item(0);
                if (firstRect && firstRect.width > 0) {
                  wordTops.push({ word: match[0], top: Math.round(firstRect.top) });
                }
                match = regex.exec(txt);
              }
              node = walker.nextNode();
            }

            if (wordTops.length >= 3) {
              const lines: string[][] = [];
              let prevTop: number | null = null;
              for (const wt of wordTops) {
                if (prevTop === null || Math.abs(wt.top - prevTop) > 4) {
                  lines.push([wt.word]);
                  prevTop = wt.top;
                } else {
                  lines[lines.length - 1].push(wt.word);
                }
              }
              if (lines.length >= 2 && lines[lines.length - 1].length === 1) {
                widows.push({
                  text: heading.textContent.trim(),
                  lineCount: lines.length,
                });
              }
            }
          }

          for (const p of document.querySelectorAll<HTMLElement>("p")) {
            const rect = p.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            const style = getComputedStyle(p);
            if (style.visibility === "hidden" || style.display === "none") continue;
            if (style.textWrap !== "pretty") {
              wrapIssues.push({ tag: "P", textWrap: style.textWrap });
            }
            const lh = Number.parseFloat(style.lineHeight);
            if (Number.isFinite(lh) && Math.round(lh) % 4 !== 0) {
              badRhythm.push({
                tag: "P",
                text: p.textContent.trim().slice(0, 40),
                lineHeightPx: lh,
              });
            }
          }

          const h1 = document.querySelector("h1");
          const h1Style = h1 ? getComputedStyle(h1) : null;

          return {
            frauncesLoaded,
            widows,
            badRhythm,
            wrapIssues,
            h1FontVariation: h1Style?.fontVariationSettings ?? "",
            h1FontFamily: h1Style?.fontFamily ?? "",
          };
        });

        expect(report.frauncesLoaded, `Fraunces Variable should load on ${route}`).toBe(true);
        expect(report.h1FontVariation).toContain("opsz");
        expect(report.h1FontVariation).toContain("SOFT");
        expect(report.h1FontVariation).toContain("WONK");
        expect(report.wrapIssues, `Wrap issues on ${route} @ ${String(width)}px`).toEqual([]);

        for (const w of report.widows) {
          widowsFound.push({ route, width, ...w });
        }
        for (const r of report.badRhythm) {
          rhythmViolations.push({ route, width, ...r });
        }
      }
    }

    expect(widowsFound, `Heading widows detected: ${JSON.stringify(widowsFound, null, 2)}`).toEqual(
      [],
    );
    expect(
      rhythmViolations,
      `4px baseline violations detected: ${JSON.stringify(rhythmViolations, null, 2)}`,
    ).toEqual([]);
  });

  test("recalculates HeadlineReveal line indices on resize and applies tabular-nums to hero metrics", async ({
    page,
  }) => {
    await installMocks(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);

    const h1 = page.locator("h1");
    const desktopLines = Number(await h1.getAttribute("data-line-count"));
    expect(desktopLines).toBeGreaterThanOrEqual(1);

    const heroAmount = page.getByTestId("hero-saved");
    await expect(heroAmount).toBeVisible();
    const heroNumStyle = await heroAmount.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        fontFamily: s.fontFamily,
        fontVariantNumeric: s.fontVariantNumeric,
      };
    });
    expect(heroNumStyle.fontFamily).toContain("Fraunces");
    expect(heroNumStyle.fontVariantNumeric).toContain("tabular-nums");

    await page.setViewportSize({ width: 320, height: 800 });
    await page.waitForTimeout(200);
    const mobileLines = Number(await h1.getAttribute("data-line-count"));
    expect(mobileLines).toBeGreaterThanOrEqual(desktopLines);
  });
});
