import { useSyncExternalStore } from "react";

export type MotionMode = "full" | "reduced" | "off";

const STORAGE_KEY = "oriel.gateway.motion_override.v1";

function readStoredOverride(): MotionMode | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage?.getItem(STORAGE_KEY);
    if (raw === "full" || raw === "reduced" || raw === "off") return raw;
    return null;
  } catch {
    return null;
  }
}

function getOsPrefersReduced(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

let userOverride: MotionMode | null = readStoredOverride();
let osReduced = getOsPrefersReduced();
let cachedMatchMediaFn: unknown =
  typeof window !== "undefined" ? Reflect.get(window, "matchMedia") : undefined;
const listeners = new Set<() => void>();

export function getEffectiveMotionMode(): MotionMode {
  if (userOverride !== null) return userOverride;
  const currentFn = typeof window !== "undefined" ? Reflect.get(window, "matchMedia") : undefined;
  if (currentFn !== cachedMatchMediaFn) {
    cachedMatchMediaFn = currentFn;
    osReduced = getOsPrefersReduced();
  }
  return osReduced ? "reduced" : "full";
}

export function getMotionOverride(): MotionMode | null {
  return userOverride;
}

export function syncMotionAttribute(): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.motion = getEffectiveMotionMode();
}

function notify(): void {
  syncMotionAttribute();
  for (const fn of listeners) {
    fn();
  }
}

export function setMotionOverride(mode: MotionMode | null): void {
  userOverride = mode;
  if (typeof window !== "undefined") {
    try {
      if (mode === null) {
        window.sessionStorage?.removeItem(STORAGE_KEY);
      } else {
        window.sessionStorage?.setItem(STORAGE_KEY, mode);
      }
    } catch {
      // Ignore storage failures
    }
  }
  notify();
}

export function resetMotionOverrideForTests(): void {
  userOverride = null;
  osReduced = getOsPrefersReduced();
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage?.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage failures
    }
  }
  notify();
}

export function refreshOsReducedMotion(): void {
  const next = getOsPrefersReduced();
  if (next !== osReduced) {
    osReduced = next;
    notify();
  }
}

if (typeof window !== "undefined") {
  syncMotionAttribute();
  if (typeof window.matchMedia === "function") {
    try {
      const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
      mql.addEventListener("change", (ev) => {
        osReduced = ev.matches;
        notify();
      });
    } catch {
      // Ignore mock matchMedia errors in unit tests
    }
  }
}

export function useMotionMode(): MotionMode {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window !== "undefined") {
        osReduced = getOsPrefersReduced();
        syncMotionAttribute();
      }
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    () => {
      osReduced = getOsPrefersReduced();
      return getEffectiveMotionMode();
    },
    () => "full",
  );
}
