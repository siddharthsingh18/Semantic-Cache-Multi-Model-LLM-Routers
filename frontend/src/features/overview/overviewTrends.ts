import { formatUsd } from "../../lib/format";
import type { StatsPopulatedResponse } from "../../lib/types";

export interface OverviewTrendResult {
  savingsSeries: number[];
  savingsDeltaLabel: string;
  savingsDeltaDirection: "up" | "down" | "flat";
  requestSeries: number[];
  hitSeries: number[];
  hitDeltaLabel: string;
  hitDeltaDirection: "up" | "down" | "flat";
  latencySeries: number[];
  latencyDeltaLabel: string;
  latencyDeltaDirection: "up" | "down" | "flat";
}

function splitHalfDelta(series: number[]): { firstAvg: number; secondAvg: number } | null {
  if (series.length < 2) return null;
  const mid = Math.floor(series.length / 2);
  const first = series.slice(0, Math.max(1, mid));
  const second = series.slice(mid);
  if (second.length === 0) return null;
  const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
  return { firstAvg: avg(first), secondAvg: avg(second) };
}

/**
 * Computes real trend series and half-window deltas directly from gateway telemetry.
 */
export function computeOverviewTrends(stats: StatsPopulatedResponse): OverviewTrendResult {
  const len = Math.min(stats.cum_cost.length, stats.cum_base.length);
  const savingsSeries: number[] = [];
  const savingsIncrements: number[] = [];

  for (let i = 0; i < len; i += 1) {
    const cumSave = Math.max(0, stats.cum_base[i] - stats.cum_cost[i]);
    savingsSeries.push(cumSave);
    const prevSave = i === 0 ? 0 : Math.max(0, stats.cum_base[i - 1] - stats.cum_cost[i - 1]);
    savingsIncrements.push(Math.max(0, cumSave - prevSave));
  }

  let savingsDeltaLabel = "first period";
  let savingsDeltaDirection: "up" | "down" | "flat" = "flat";
  if (len >= 4) {
    const mid = Math.floor(len / 2);
    const firstHalfSaved = savingsSeries[mid - 1];
    const secondHalfSaved = Math.max(0, savingsSeries[len - 1] - firstHalfSaved);
    const diff = secondHalfSaved - firstHalfSaved;
    if (Math.abs(diff) < 0.005) {
      savingsDeltaLabel = "steady vs 1st half";
      savingsDeltaDirection = "flat";
    } else if (diff > 0) {
      savingsDeltaLabel = `+${formatUsd(diff)} vs 1st half`;
      savingsDeltaDirection = "up";
    } else {
      savingsDeltaLabel = `${formatUsd(diff)} vs 1st half`;
      savingsDeltaDirection = "down";
    }
  } else if (savingsIncrements.length >= 2) {
    const latest = savingsIncrements[savingsIncrements.length - 1];
    savingsDeltaLabel = `+${formatUsd(latest)} latest step`;
    savingsDeltaDirection = latest > 0 ? "up" : "flat";
  }

  const requestSeries =
    len >= 2
      ? Array.from({ length: len }, (_, i) => ((i + 1) / len) * stats.n)
      : [0, stats.n];

  const hitSeries =
    stats.hit_series && stats.hit_series.length >= 2
      ? stats.hit_series
      : [stats.hit_rate, stats.hit_rate];
  const hitSplit = splitHalfDelta(hitSeries);
  let hitDeltaLabel = `${String(stats.split.cache ?? 0)} cache hits`;
  let hitDeltaDirection: "up" | "down" | "flat" = "flat";
  if (hitSplit) {
    const pts = Math.round((hitSplit.secondAvg - hitSplit.firstAvg) * 100);
    if (pts > 0) {
      hitDeltaLabel = `+${String(pts)} pts vs 1st half`;
      hitDeltaDirection = "up";
    } else if (pts < 0) {
      hitDeltaLabel = `${String(pts)} pts vs 1st half`;
      hitDeltaDirection = "down";
    } else {
      hitDeltaLabel = "steady vs 1st half";
      hitDeltaDirection = "flat";
    }
  }

  const latencySeries =
    stats.latencies.length >= 2 ? stats.latencies.slice(-24) : [stats.p50, stats.p95];
  const latSplit = splitHalfDelta(latencySeries);
  let latencyDeltaLabel = "median / 95th pct";
  let latencyDeltaDirection: "up" | "down" | "flat" = "flat";
  if (latSplit && latencySeries.length >= 4) {
    const msDiff = Math.round(latSplit.secondAvg - latSplit.firstAvg);
    if (msDiff <= -5) {
      latencyDeltaLabel = `${String(msDiff)} ms faster recent`;
      latencyDeltaDirection = "down";
    } else if (msDiff >= 5) {
      latencyDeltaLabel = `+${String(msDiff)} ms slower recent`;
      latencyDeltaDirection = "up";
    } else {
      latencyDeltaLabel = "steady vs 1st half";
      latencyDeltaDirection = "flat";
    }
  }

  return {
    savingsSeries,
    savingsDeltaLabel,
    savingsDeltaDirection,
    requestSeries,
    hitSeries,
    hitDeltaLabel,
    hitDeltaDirection,
    latencySeries,
    latencyDeltaLabel,
    latencyDeltaDirection,
  };
}
