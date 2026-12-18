import { useSyncExternalStore } from "react";

export type DensityMode = "comfortable" | "compact";

const DENSITY_STORAGE_KEY = "oriel.gateway.density.v1";
const RAIL_STORAGE_KEY = "oriel.gateway.rail_collapsed.v1";

interface LayoutPrefsSnapshot {
  density: DensityMode;
  railCollapsed: boolean;
}

function readStoredDensity(): DensityMode {
  if (typeof window === "undefined") return "comfortable";
  try {
    const raw = window.sessionStorage?.getItem(DENSITY_STORAGE_KEY);
    return raw === "compact" ? "compact" : "comfortable";
  } catch {
    return "comfortable";
  }
}

function readStoredRailCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage?.getItem(RAIL_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

let snapshot: LayoutPrefsSnapshot = {
  density: readStoredDensity(),
  railCollapsed: readStoredRailCollapsed(),
};

const listeners = new Set<() => void>();

function applyDomAttributes(next: LayoutPrefsSnapshot) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.density = next.density;
  document.documentElement.dataset.railCollapsed = next.railCollapsed ? "true" : "false";
}

if (typeof document !== "undefined") {
  applyDomAttributes(snapshot);
}

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function setDensityMode(density: DensityMode): void {
  if (snapshot.density === density) return;
  snapshot = { ...snapshot, density };
  try {
    window.sessionStorage?.setItem(DENSITY_STORAGE_KEY, density);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
  applyDomAttributes(snapshot);
  emit();
}

export function setRailCollapsed(railCollapsed: boolean): void {
  if (snapshot.railCollapsed === railCollapsed) return;
  snapshot = { ...snapshot, railCollapsed };
  try {
    window.sessionStorage?.setItem(RAIL_STORAGE_KEY, railCollapsed ? "1" : "0");
  } catch {
    // Ignore storage quota / privacy mode errors
  }
  applyDomAttributes(snapshot);
  emit();
}

export function toggleDensityMode(): DensityMode {
  const next: DensityMode = snapshot.density === "compact" ? "comfortable" : "compact";
  setDensityMode(next);
  return next;
}

export function toggleRailCollapsed(): boolean {
  const next = !snapshot.railCollapsed;
  setRailCollapsed(next);
  return next;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): LayoutPrefsSnapshot {
  return snapshot;
}

export function useDensityMode(): DensityMode {
  return useSyncExternalStore(
    subscribe,
    () => getSnapshot().density,
    () => "comfortable",
  );
}

export function useRailCollapsed(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => getSnapshot().railCollapsed,
    () => false,
  );
}
