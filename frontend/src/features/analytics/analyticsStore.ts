import { useSyncExternalStore } from "react";

export type AnalyticsTabId = "live" | "cache" | "router" | "system";

interface AnalyticsUiState {
  highlightedKey: string | null;
  showCi: boolean;
  showAnnotations: boolean;
  seenTabs: ReadonlySet<AnalyticsTabId>;
}

let state: AnalyticsUiState = {
  highlightedKey: null,
  showCi: true,
  showAnnotations: true,
  seenTabs: new Set<AnalyticsTabId>(),
};

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): AnalyticsUiState {
  return state;
}

export function setAnalyticsHighlight(key: string | null): void {
  if (state.highlightedKey === key) return;
  state = { ...state, highlightedKey: key };
  emit();
}

export function toggleAnalyticsCi(): void {
  state = { ...state, showCi: !state.showCi };
  emit();
}

export function toggleAnalyticsAnnotations(): void {
  state = { ...state, showAnnotations: !state.showAnnotations };
  emit();
}

export function markAnalyticsTabSeen(tab: AnalyticsTabId): void {
  if (state.seenTabs.has(tab)) return;
  const next = new Set(state.seenTabs);
  next.add(tab);
  state = { ...state, seenTabs: next };
  emit();
}

export function resetAnalyticsUiForTests(): void {
  state = {
    highlightedKey: null,
    showCi: true,
    showAnnotations: true,
    seenTabs: new Set<AnalyticsTabId>(),
  };
  emit();
}

export function useAnalyticsUi(): AnalyticsUiState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Token-boundary highlight matcher so hovering e.g. an embedder highlights its points/bars without false prefix matches. */
export function matchesAnalyticsHighlight(
  highlightedKey: string | null,
  candidates: ReadonlyArray<string | undefined | null>,
): boolean {
  if (!highlightedKey) return true;
  for (const raw of candidates) {
    if (!raw) continue;
    if (raw === highlightedKey) return true;
    if (
      raw.startsWith(`${highlightedKey}::`) ||
      raw.startsWith(`${highlightedKey} (`) ||
      highlightedKey.startsWith(`${raw}::`) ||
      highlightedKey.startsWith(`${raw} (`)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Min-max bucket downsampling for large time/metric series (>2,000 points),
 * preserving boundary points and per-bucket extrema in original X order.
 */
export function decimateMinMax<T extends { x: number; y: number }>(
  points: ReadonlyArray<T>,
  maxPoints = 2000,
): T[] {
  const cap = Math.max(4, Math.floor(maxPoints));
  if (points.length <= cap) return [...points];
  const innerCount = cap - 2;
  const bucketCount = Math.max(1, Math.floor(innerCount / 2));
  const out: T[] = [points[0]];
  const span = points.length - 2;
  for (let b = 0; b < bucketCount; b += 1) {
    const start = 1 + Math.floor((b * span) / bucketCount);
    const end = Math.min(points.length - 1, 1 + Math.floor(((b + 1) * span) / bucketCount));
    if (start >= end) continue;
    let minIdx = start;
    let maxIdx = start;
    for (let i = start + 1; i < end; i += 1) {
      if (points[i].y < points[minIdx].y) minIdx = i;
      if (points[i].y > points[maxIdx].y) maxIdx = i;
    }
    if (minIdx === maxIdx) {
      out.push(points[minIdx]);
    } else if (minIdx < maxIdx) {
      out.push(points[minIdx], points[maxIdx]);
    } else {
      out.push(points[maxIdx], points[minIdx]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}
