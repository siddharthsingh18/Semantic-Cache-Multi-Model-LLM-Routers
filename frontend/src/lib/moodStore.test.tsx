import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyThemesContrast } from "../../scripts/checkThemeContrast.mjs";
import type { StatsPopulatedResponse } from "./types";
import {
  applyMoodThemeToDom,
  deriveMoodFromStats,
  deriveMoodFromSystem,
  deriveMoodFromTimeOfDay,
  getMoodPreference,
  reloadMoodPreferenceFromStorage,
  resolveMoodTheme,
  setMoodPreference,
} from "./moodStore";

const BASE_STATS: StatsPopulatedResponse = {
  n: 100,
  cost: 0.4,
  baseline: 2.0,
  baseline_cost_estimated: false,
  savings: 0.8,
  hit_rate: 0.55,
  p50: 12,
  p95: 250,
  accuracy: 0.94,
  split: { cache: 55, small: 35, large: 10 },
  wrong_cache_hits: 0,
  blocked: 2,
  cache_errors: 0,
  cum_cost: [0.2, 0.4],
  cum_base: [1.0, 2.0],
  latencies: [5, 120],
  guard: true,
};

const memStorage = (() => {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (idx: number) => [...store.keys()][idx] ?? null,
    get length() {
      return store.size;
    },
  };
})();

describe("moodStore & contrast verification", () => {
  afterEach(() => {
    memStorage.clear();
    setMoodPreference("auto-stats");
    delete document.documentElement.dataset.moodTheme;
    document.documentElement.style.colorScheme = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("derives calm, hit-streak, and alert moods from gateway stats", () => {
    expect(deriveMoodFromStats({ n: 0 })).toBe("calm");
    expect(deriveMoodFromStats(BASE_STATS)).toBe("calm");

    expect(
      deriveMoodFromStats({
        ...BASE_STATS,
        hit_rate: 0.84,
      }),
    ).toBe("hit-streak");

    // Block rate >= 8% triggers alert
    expect(
      deriveMoodFromStats({
        ...BASE_STATS,
        hit_rate: 0.88,
        blocked: 9,
      }),
    ).toBe("alert");

    // Cache errors >= 2 or connection failure streak >= 2 triggers alert
    expect(deriveMoodFromStats({ ...BASE_STATS, cache_errors: 2 })).toBe("alert");
    expect(deriveMoodFromStats(BASE_STATS, 2)).toBe("alert");
  });

  it("supports system light/dark and time-of-day auto resolution plus manual pinning", () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((q: string) => ({
        matches: q.includes("prefers-color-scheme: light"),
        media: q,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    expect(deriveMoodFromSystem()).toBe("dawn");

    expect(deriveMoodFromTimeOfDay(new Date(2026, 5, 1, 9, 0, 0))).toBe("dawn");
    expect(deriveMoodFromTimeOfDay(new Date(2026, 5, 1, 21, 30, 0))).toBe("calm");

    // Pinned theme overrides stats, system, and time
    expect(
      resolveMoodTheme({
        preference: "alert",
        stats: { ...BASE_STATS, hit_rate: 0.92 },
        date: new Date(2026, 5, 1, 10, 0, 0),
      }),
    ).toBe("alert");

    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: memStorage,
    });
    setMoodPreference("dawn");
    reloadMoodPreferenceFromStorage();
    expect(getMoodPreference()).toBe("dawn");

    applyMoodThemeToDom("dawn");
    expect(document.documentElement.dataset.moodTheme).toBe("dawn");
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("verifies tokens.css passes WCAG 4.5:1 across all 4 themes and fails low-contrast overrides", () => {
    const tokensPath = path.resolve(process.cwd(), "src/styles/tokens.css");
    const cssText = fs.readFileSync(tokensPath, "utf-8");

    const okResult = verifyThemesContrast(cssText);
    expect(okResult.failures).toEqual([]);
    expect(okResult.results.length).toBeGreaterThanOrEqual(48);

    // Injecting low contrast into Dawn must fail the contrast gate
    const brokenCss = cssText.replace(
      "--color-text-muted: #523e68;",
      "--color-text-muted: #e9d5ff;",
    );
    const failResult = verifyThemesContrast(brokenCss);
    expect(failResult.failures.length).toBeGreaterThan(0);
    expect(failResult.failures.some((f) => f.theme === "dawn" && f.pair.includes("muted"))).toBe(
      true,
    );
  });
});
