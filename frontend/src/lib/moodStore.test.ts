import { afterEach, describe, expect, it } from "vitest";
import {
  applyMoodTheme,
  getActiveMoodTheme,
  resolveMoodTheme,
  resolveStatsMood,
  setMoodPreferences,
  THEME_META_COLOR,
} from "./moodStore";
import type { StatsPopulatedResponse } from "./types";

const BASE_STATS: StatsPopulatedResponse = {
  n: 20,
  cost: 0.4,
  baseline: 2.0,
  baseline_cost_estimated: true,
  savings: 0.8,
  hit_rate: 0.5,
  hit_series: [0.5],
  p50: 12,
  p95: 300,
  accuracy: null,
  split: { cache: 10, small: 6, large: 4 },
  wrong_cache_hits: null,
  blocked: 1,
  cache_errors: 0,
  cum_cost: [0.4],
  cum_base: [2.0],
  latencies: [12, 300],
  guard: true,
};

describe("moodStore", () => {
  afterEach(() => {
    setMoodPreferences({ mood: "auto", appearance: "auto-mood" });
    applyMoodTheme("calm");
  });

  it("derives Alert, Hit streak, and Calm from live stats", () => {
    expect(resolveStatsMood({ n: 0 })).toBe("calm");
    expect(resolveStatsMood({ ...BASE_STATS, hit_rate: 0.82 })).toBe("hit-streak");
    expect(resolveStatsMood({ ...BASE_STATS, cache_errors: 1 })).toBe("alert");
    expect(resolveStatsMood({ ...BASE_STATS, blocked: 9, n: 20 })).toBe("alert");
    expect(resolveStatsMood({ ...BASE_STATS, wrong_cache_hits: 1 })).toBe("alert");
  });

  it("honors pinned themes, system light mode, and time-of-day Dawn", () => {
    expect(
      resolveMoodTheme(BASE_STATS, { mood: "dawn", appearance: "auto-mood" }, { osLight: false }),
    ).toBe("dawn");
    expect(
      resolveMoodTheme(BASE_STATS, { mood: "auto", appearance: "system" }, { osLight: true }),
    ).toBe("dawn");
    expect(
      resolveMoodTheme(BASE_STATS, { mood: "auto", appearance: "time-of-day" }, { hour: 10 }),
    ).toBe("dawn");
    expect(
      resolveMoodTheme(
        { ...BASE_STATS, hit_rate: 0.9 },
        { mood: "auto", appearance: "time-of-day" },
        { hour: 22 },
      ),
    ).toBe("hit-streak");
    expect(
      resolveMoodTheme({ ...BASE_STATS, cache_errors: 2 }, { mood: "auto", appearance: "dark" }),
    ).toBe("calm");
  });

  it("applies active data-theme and syncs meta theme-color", () => {
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "theme-color");
      document.head.appendChild(meta);
    }

    applyMoodTheme("hit-streak");
    expect(getActiveMoodTheme()).toBe("hit-streak");
    expect(document.documentElement.dataset.theme).toBe("hit-streak");
    expect(meta.getAttribute("content")).toBe(THEME_META_COLOR["hit-streak"]);
  });
});
