import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { getMaxFailureStreak, subscribeConnectionTelemetry } from "./connectionStore";
import { queryKeys } from "./queries";
import { isPopulatedStats, type StatsResponse } from "./types";

export type MoodTheme = "calm" | "hit-streak" | "alert" | "dawn";
export type MoodPreference = "auto-stats" | "system" | "time-of-day" | MoodTheme;

export interface MoodThemeInfo {
  id: MoodTheme;
  label: string;
  description: string;
  swatch: string;
}

export const MOOD_THEMES: MoodThemeInfo[] = [
  {
    id: "calm",
    label: "Calm",
    description: "Default midnight violet glass",
    swatch: "#a78bfa",
  },
  {
    id: "hit-streak",
    label: "Hit streak",
    description: "Teal glow when cache hits surge",
    swatch: "#2dd4bf",
  },
  {
    id: "alert",
    label: "Alert",
    description: "Warm amber-magenta on error or block spikes",
    swatch: "#fbbf24",
  },
  {
    id: "dawn",
    label: "Dawn",
    description: "Light peach & lavender daylight glass",
    swatch: "#fdba8c",
  },
];

export interface MoodPreferenceOption {
  id: MoodPreference;
  label: string;
}

export const MOOD_PREFERENCE_OPTIONS: MoodPreferenceOption[] = [
  { id: "auto-stats", label: "Auto (live stats)" },
  { id: "system", label: "System light / dark" },
  { id: "time-of-day", label: "Time of day" },
  { id: "calm", label: "Pin: Calm" },
  { id: "hit-streak", label: "Pin: Hit streak" },
  { id: "alert", label: "Pin: Alert" },
  { id: "dawn", label: "Pin: Dawn" },
];

const MOOD_STORAGE_KEY = "gateway.moodPref.v1";
const listeners = new Set<() => void>();

export function isMoodTheme(value: unknown): value is MoodTheme {
  return value === "calm" || value === "hit-streak" || value === "alert" || value === "dawn";
}

export function isMoodPreference(value: unknown): value is MoodPreference {
  return (
    value === "auto-stats" || value === "system" || value === "time-of-day" || isMoodTheme(value)
  );
}

function getSafeStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readStoredMoodPreference(): MoodPreference {
  const storage = getSafeStorage();
  if (!storage) return "auto-stats";
  try {
    const raw = storage.getItem(MOOD_STORAGE_KEY);
    return isMoodPreference(raw) ? raw : "auto-stats";
  } catch {
    return "auto-stats";
  }
}

let currentPreference: MoodPreference = readStoredMoodPreference();
let currentActiveMood: MoodTheme = "calm";

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getMoodPreference(): MoodPreference {
  return currentPreference;
}

export function setMoodPreference(next: MoodPreference): void {
  currentPreference = next;
  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.setItem(MOOD_STORAGE_KEY, next);
    } catch {
      // Ignore storage quota or security restrictions.
    }
  }
  emit();
}

export function reloadMoodPreferenceFromStorage(): void {
  currentPreference = readStoredMoodPreference();
  emit();
}

export function subscribeMoodPreference(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMoodPreference(): MoodPreference {
  return useSyncExternalStore(subscribeMoodPreference, getMoodPreference, getMoodPreference);
}

export function getActiveMood(): MoodTheme {
  return currentActiveMood;
}

export function deriveMoodFromStats(stats?: StatsResponse | null, maxFailureStreak = 0): MoodTheme {
  if (maxFailureStreak >= 2) {
    return "alert";
  }
  if (!stats || !isPopulatedStats(stats)) {
    return "calm";
  }
  const errorOrBlockRate = (stats.blocked + stats.cache_errors) / Math.max(1, stats.n);
  if (
    stats.cache_errors >= 2 ||
    (stats.wrong_cache_hits ?? 0) > 0 ||
    stats.blocked >= 20 ||
    (stats.n >= 10 && errorOrBlockRate >= 0.08)
  ) {
    return "alert";
  }
  if (stats.n >= 10 && stats.hit_rate >= 0.75) {
    return "hit-streak";
  }
  return "calm";
}

export function deriveMoodFromSystem(): MoodTheme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "calm";
  }
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "dawn" : "calm";
}

export function deriveMoodFromTimeOfDay(date: Date = new Date()): MoodTheme {
  const hour = date.getHours();
  return hour >= 6 && hour < 18 ? "dawn" : "calm";
}

export function resolveMoodTheme({
  preference,
  stats,
  maxFailureStreak = 0,
  date,
}: {
  preference: MoodPreference;
  stats?: StatsResponse | null;
  maxFailureStreak?: number;
  date?: Date;
}): MoodTheme {
  if (isMoodTheme(preference)) {
    return preference;
  }
  if (preference === "system") {
    return deriveMoodFromSystem();
  }
  if (preference === "time-of-day") {
    return deriveMoodFromTimeOfDay(date);
  }
  return deriveMoodFromStats(stats, maxFailureStreak);
}

const MOOD_THEME_COLORS: Record<MoodTheme, string> = {
  calm: "#090612",
  "hit-streak": "#051116",
  alert: "#140711",
  dawn: "#fdf6f2",
};

export function getThemeColorForMood(theme: MoodTheme): string {
  return MOOD_THEME_COLORS[theme];
}

export function applyMoodThemeToDom(theme: MoodTheme): void {
  currentActiveMood = theme;
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (root.dataset.moodTheme !== theme) {
      root.dataset.moodTheme = theme;
    }
    root.style.colorScheme = theme === "dawn" ? "light" : "dark";
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute("content", MOOD_THEME_COLORS[theme]);
    }
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("llm-gateway:mood-theme", { detail: { theme } }));
  }
}

export function syncMoodController(queryClient: QueryClient): MoodTheme {
  const stats = queryClient.getQueryData<StatsResponse>(queryKeys.stats) ?? null;
  const maxFailureStreak = getMaxFailureStreak(queryClient);
  const resolved = resolveMoodTheme({
    preference: getMoodPreference(),
    stats,
    maxFailureStreak,
  });
  applyMoodThemeToDom(resolved);
  return resolved;
}

export function useMoodController(queryClient: QueryClient): {
  preference: MoodPreference;
  activeMood: MoodTheme;
} {
  const preference = useMoodPreference();
  const [activeMood, setActiveMood] = useState<MoodTheme>(() => syncMoodController(queryClient));

  useEffect(() => {
    const update = () => {
      const next = syncMoodController(queryClient);
      setActiveMood(next);
    };

    update();

    const unsubCache = queryClient.getQueryCache().subscribe((event) => {
      const key = event.query.queryKey as readonly unknown[];
      if (key[0] === "stats" || key[0] === "health") {
        update();
      }
    });
    const unsubTelemetry = subscribeConnectionTelemetry(queryClient, update);

    let mql: MediaQueryList | null = null;
    if (
      preference === "system" &&
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function"
    ) {
      mql = window.matchMedia("(prefers-color-scheme: light)");
      mql.addEventListener("change", update);
    }

    const clockId =
      preference === "time-of-day" && typeof window !== "undefined"
        ? window.setInterval(update, 60_000)
        : 0;

    return () => {
      unsubCache();
      unsubTelemetry();
      mql?.removeEventListener("change", update);
      if (clockId !== 0) {
        window.clearInterval(clockId);
      }
    };
  }, [queryClient, preference]);

  return { preference, activeMood };
}

export function describeMoodReason(preference: MoodPreference, activeMood: MoodTheme): string {
  const label = MOOD_THEMES.find((m) => m.id === activeMood)?.label ?? activeMood;
  if (isMoodTheme(preference)) {
    return `${label} · pinned in Settings`;
  }
  if (preference === "system") {
    return `${label} · follows system light/dark`;
  }
  if (preference === "time-of-day") {
    return `${label} · time-of-day schedule (Dawn 06:00–18:00)`;
  }
  return `${label} · from live gateway stats`;
}
