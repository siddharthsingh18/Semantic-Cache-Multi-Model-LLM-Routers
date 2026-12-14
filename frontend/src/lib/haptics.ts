import { useSyncExternalStore } from "react";
import { getEffectiveMotionMode } from "./motionStore";

const PREFS_KEY = "oriel.gateway.haptics.v1";

function readInitialHaptics(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage?.getItem(PREFS_KEY) === "1";
  } catch {
    return false;
  }
}

let hapticsEnabled = readInitialHaptics();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getHapticsEnabled(): boolean {
  return hapticsEnabled;
}

export function setHapticsEnabled(enabled: boolean): void {
  hapticsEnabled = enabled;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage?.setItem(PREFS_KEY, enabled ? "1" : "0");
    } catch {
      // Ignore storage unavailability
    }
  }
  notify();
}

export function useHapticsEnabled(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => hapticsEnabled,
    () => false,
  );
}

/**
 * Triggers subtle tactile feedback on mobile browsers when opted in by the user
 * and when reduced-motion is inactive.
 */
export function triggerHaptic(durationMs = 10): boolean {
  if (!hapticsEnabled || typeof window === "undefined") return false;
  try {
    if (getEffectiveMotionMode() !== "full") {
      return false;
    }
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    if (!nav || typeof nav.vibrate !== "function") {
      return false;
    }
    return nav.vibrate(durationMs);
  } catch {
    return false;
  }
}
