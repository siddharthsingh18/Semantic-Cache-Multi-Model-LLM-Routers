import { useSyncExternalStore } from "react";

const HAPTICS_STORAGE_KEY = "gateway.haptics.v1";
const listeners = new Set<() => void>();

function getSafeStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readStoredHaptics(): boolean {
  const storage = getSafeStorage();
  if (!storage) return false;
  try {
    return storage.getItem(HAPTICS_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

let hapticsEnabled = readStoredHaptics();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getHapticsEnabled(): boolean {
  return hapticsEnabled;
}

export function setHapticsEnabled(next: boolean): void {
  hapticsEnabled = next;
  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.setItem(HAPTICS_STORAGE_KEY, next ? "true" : "false");
    } catch {
      // Ignore storage quota or security restrictions cleanly.
    }
  }
  emit();
}

export function reloadHapticsFromStorage(): void {
  hapticsEnabled = readStoredHaptics();
  emit();
}

export function subscribeHaptics(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useHapticsEnabled(): boolean {
  return useSyncExternalStore(subscribeHaptics, getHapticsEnabled, getHapticsEnabled);
}

export function isMobileCoarsePointer(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return (
    window.matchMedia("(pointer: coarse)").matches || window.matchMedia("(hover: none)").matches
  );
}

export function isReducedMotionActive(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Triggers a light 10ms tactile pulse on mobile coarse-pointer devices when
 * the user has enabled haptics in Settings and reduced motion is not set.
 */
export function triggerHaptic(durationMs = 10): boolean {
  if (!hapticsEnabled || isReducedMotionActive() || !isMobileCoarsePointer()) {
    return false;
  }
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") {
    return false;
  }
  return navigator.vibrate(durationMs);
}
