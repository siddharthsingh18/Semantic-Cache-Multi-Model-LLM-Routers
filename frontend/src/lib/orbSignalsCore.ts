import type { GatewayRecord, StatsResponse } from "./types";
import { isPopulatedStats } from "./types";

export type OrbEventType = "cache_hit" | "guard_block" | "large_call" | "error";

export interface OrbSignalEvent {
  id: number;
  type: OrbEventType;
  ts: number;
}

export interface OrbTierShares {
  cache: number;
  small: number;
  large: number;
}

export interface OrbSignalsSnapshot {
  requestRate: number;
  tierShares: OrbTierShares;
  hitRate: number;
  events: readonly OrbSignalEvent[];
  shimmerLoad: number;
  latestLabel: string;
}

export const ORB_EVENT_LABELS: Record<OrbEventType, string> = {
  cache_hit: "Cache hit",
  guard_block: "Near-miss blocked",
  large_call: "Large-model call",
  error: "Gateway error",
};

export interface MappedOrbUniformTargets {
  breathRate: number;
  noiseSpeed: number;
  hitBias: number;
}

/** Map live requestRate (req/s) and hitRate (0..1) to continuous shader targets. */
export function mapSignalsToOrbTargets(
  requestRate: number,
  hitRate: number,
  idleBreathRate = 0.35,
  idleNoiseSpeed = 0.08,
): MappedOrbUniformTargets {
  const safeRate = Math.max(0, requestRate);
  const load = 1 - Math.exp(-safeRate / 12);
  const clampedHit = Math.max(0, Math.min(1, hitRate));
  return {
    breathRate: idleBreathRate + (1.1 - idleBreathRate) * load,
    noiseSpeed: idleNoiseSpeed + (0.2 - idleNoiseSpeed) * load,
    hitBias: Math.min(0.25, clampedHit * 0.25),
  };
}

/** Merge > 12 events/s bursts into shimmer (returns emitted ripple events + normalized shimmer). */
export function filterAndMergeBurstEvents(
  incoming: readonly OrbEventType[],
  recentTimestamps: number[],
  nowMs: number,
  nextIdRef: { current: number },
): { emitted: OrbSignalEvent[]; mergedShimmer: number; recentTimestamps: number[] } {
  const cutoff = nowMs - 1000;
  const activeWindow = recentTimestamps.filter((ts) => ts >= cutoff);
  const emitted: OrbSignalEvent[] = [];
  let overflowCount = 0;

  for (const kind of incoming) {
    activeWindow.push(nowMs);
    if (activeWindow.length <= 12) {
      nextIdRef.current += 1;
      emitted.push({ id: nextIdRef.current, type: kind, ts: nowMs });
    } else {
      overflowCount += 1;
    }
  }
  const mergedShimmer = Math.min(
    1,
    overflowCount > 0 || activeWindow.length > 12 ? (activeWindow.length - 10) / 14 : 0,
  );
  return { emitted, mergedShimmer, recentTimestamps: activeWindow };
}

export interface StatsCursor {
  n: number;
  cache: number;
  blocked: number;
  large: number;
  errors: number;
  lastResponseId: string | null;
  ts: number;
}

export function extractIncrementalEvents(
  prev: StatsCursor | null,
  stats: StatsResponse | undefined,
  logs: readonly GatewayRecord[] | undefined,
  nowMs: number,
): { cursor: StatsCursor | null; events: OrbEventType[]; rawRate: number } {
  if (!isPopulatedStats(stats)) {
    return { cursor: null, events: [], rawRate: 0 };
  }
  const curErrors = (stats.wrong_cache_hits ?? 0) + stats.cache_errors;
  const curCache = stats.split.cache ?? 0;
  const curLarge = stats.split.large ?? 0;
  const lastLogId = logs && logs.length > 0 ? logs[logs.length - 1].response_id : null;
  const nextCursor: StatsCursor = {
    n: stats.n,
    cache: curCache,
    blocked: stats.blocked,
    large: curLarge,
    errors: curErrors,
    lastResponseId: lastLogId,
    ts: nowMs,
  };
  if (!prev || stats.n < prev.n) {
    return { cursor: nextCursor, events: [], rawRate: 0 };
  }
  const events: OrbEventType[] = [];
  // Prefer concrete log tail diffs when newly arrived records are present
  if (logs && prev.lastResponseId && lastLogId && lastLogId !== prev.lastResponseId) {
    const idx = logs.findIndex((r) => r.response_id === prev.lastResponseId);
    const fresh = idx >= 0 ? logs.slice(idx + 1) : logs.slice(-4);
    for (const r of fresh) {
      if (r.error || r.wrong_cache_hit) events.push("error");
      else if (r.cache_hit) events.push("cache_hit");
      else if (r.cache_reason?.toLowerCase().includes("block")) events.push("guard_block");
      else if (r.model === "large") events.push("large_call");
    }
  } else if (stats.n > prev.n) {
    if (curErrors > prev.errors) events.push("error");
    if (stats.blocked > prev.blocked) events.push("guard_block");
    if (curCache > prev.cache) events.push("cache_hit");
    if (curLarge > prev.large) events.push("large_call");
  }
  const dtSec = Math.max(0.5, (nowMs - prev.ts) / 1000);
  const rawRate = stats.n > prev.n ? (stats.n - prev.n) / dtSec : 0;
  return { cursor: nextCursor, events, rawRate };
}
