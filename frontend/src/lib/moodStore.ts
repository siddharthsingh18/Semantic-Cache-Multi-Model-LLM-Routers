import { useSyncExternalStore } from "react";
import { isPopulatedStats, type StatsResponse } from "./types";

export type MoodTheme = "calm" | "hit-streak" | "alert" | "dawn";
export type MoodPin = "auto" | MoodTheme;
export type AppearanceMode = "auto-mood" | "system" | "time-of-day" | "dark" | "light";

export interface MoodPreferences {
  mood: MoodPin;
  appearance: AppearanceMode;
}

export const THEME_META_COLOR: Record<MoodTheme, string> = {
  calm: "#07050f",
  "hit-streak": "#041016",
  alert: "#14070e",
  dawn: "#fff3eb",
};

export const THEME_LABELS: Record<MoodTheme, string> = {
  calm: "Calm (Violet)",
  "hit-streak": "Hit streak (Teal)",
  alert: "Alert (Amber)",
  dawn: "Dawn (Light)",
};

const PREFS_KEY = "oriel.gateway.mood_prefs.v1";

function readInitialPrefs(): MoodPreferences {
  const defaults: MoodPreferences = { mood: "auto", appearance: "auto-mood" };
  if (typeof window === "undefined") return defaults;
  try {
    const raw = window.sessionStorage?.getItem(PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<MoodPreferences>;
    const validMood = new Set<MoodPin>(["auto", "calm", "hit-streak", "alert", "dawn"]);
    const validApp = new Set<AppearanceMode>([
      "auto-mood",
      "system",
      "time-of-day",
      "dark",
      "light",
    ]);
    return {
      mood: parsed.mood && validMood.has(parsed.mood) ? parsed.mood : "auto",
      appearance:
        parsed.appearance && validApp.has(parsed.appearance) ? parsed.appearance : "auto-mood",
    };
  } catch {
    return defaults;
  }
}

let prefs: MoodPreferences = readInitialPrefs();
let activeTheme: MoodTheme = "calm";

const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) {
    fn();
  }
}

export function getMoodPreferences(): MoodPreferences {
  return prefs;
}

export function setMoodPreferences(next: Partial<MoodPreferences>): void {
  prefs = {
    mood: next.mood ?? prefs.mood,
    appearance: next.appearance ?? prefs.appearance,
  };
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage?.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage unavailability
    }
  }
  notify();
}

export function getActiveMoodTheme(): MoodTheme {
  return activeTheme;
}

export function resolveStatsMood(stats?: StatsResponse): MoodTheme {
  if (!isPopulatedStats(stats)) return "calm";
  const blockRatio = stats.n >= 3 ? stats.blocked / stats.n : 0;
  if (stats.cache_errors > 0 || (stats.wrong_cache_hits ?? 0) > 0 || blockRatio >= 0.4) {
    return "alert";
  }
  if (stats.n >= 3 && stats.hit_rate >= 0.75) {
    return "hit-streak";
  }
  return "calm";
}

export function resolveMoodTheme(
  stats: StatsResponse | undefined,
  preferences: MoodPreferences,
  opts: { osLight?: boolean; hour?: number } = {},
): MoodTheme {
  if (preferences.mood !== "auto") {
    return preferences.mood;
  }
  const osLight =
    opts.osLight ??
    (typeof window !== "undefined" &&
      Boolean(window.matchMedia?.("(prefers-color-scheme: light)").matches));
  const hour = opts.hour ?? new Date().getHours();

  if (preferences.appearance === "light") return "dawn";
  if (preferences.appearance === "dark") return "calm";
  if (preferences.appearance === "system" && osLight) return "dawn";
  if (preferences.appearance === "time-of-day" && hour >= 6 && hour < 18) return "dawn";

  return resolveStatsMood(stats);
}

export function applyMoodTheme(theme: MoodTheme): void {
  const changed = activeTheme !== theme;
  activeTheme = theme;
  if (typeof document !== "undefined") {
    if (document.documentElement.dataset.theme !== theme) {
      document.documentElement.dataset.theme = theme;
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    const targetColor = THEME_META_COLOR[theme];
    if (meta && meta.getAttribute("content") !== targetColor) {
      meta.setAttribute("content", targetColor);
    }
  }
  if (changed) {
    notify();
  }
}

export function useMoodPreferences(): MoodPreferences {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    () => prefs,
    () => ({ mood: "auto", appearance: "auto-mood" }),
  );
}

export function useActiveMoodTheme(): MoodTheme {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    () => activeTheme,
    () => "calm",
  );
}
