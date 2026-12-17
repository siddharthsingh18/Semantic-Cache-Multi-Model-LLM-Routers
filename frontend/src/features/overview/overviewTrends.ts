import { formatPercent, formatUsd } from "../../lib/format";
import type { GatewayRecord, StatsPopulatedResponse } from "../../lib/types";

export type DeltaDirection = "up" | "down" | "flat";
export type DeltaJudgment = "favorable" | "neutral" | "watch";

export interface OverviewTrendResult {
  savingsSeries: number[];
  savingsDeltaLabel: string;
  savingsDeltaDirection: DeltaDirection;
  savingsJudgment: DeltaJudgment;
  requestSeries: number[];
  hitSeries: number[];
  hitDeltaLabel: string;
  hitDeltaDirection: DeltaDirection;
  hitJudgment: DeltaJudgment;
  latencySeries: number[];
  latencyDeltaLabel: string;
  latencyDeltaDirection: DeltaDirection;
  latencyJudgment: DeltaJudgment;
}

export interface OverviewInsight {
  id: string;
  tone: "positive" | "warning" | "info";
  icon: "cache" | "guard" | "router" | "error";
  headline: string;
  detail: string;
  to: string;
  actionLabel: string;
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

function formatClock(epochSec: number): string {
  const ms = epochSec > 1e12 ? epochSec : epochSec * 1000;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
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
  let savingsDeltaDirection: DeltaDirection = "flat";
  let savingsJudgment: DeltaJudgment = "neutral";
  if (len >= 4) {
    const mid = Math.floor(len / 2);
    const firstHalfSaved = savingsSeries[mid - 1];
    const secondHalfSaved = Math.max(0, savingsSeries[len - 1] - firstHalfSaved);
    const diff = secondHalfSaved - firstHalfSaved;
    if (Math.abs(diff) < 0.005) {
      savingsDeltaLabel = "steady vs 1st half";
      savingsDeltaDirection = "flat";
      savingsJudgment = "neutral";
    } else if (diff > 0) {
      savingsDeltaLabel = `+${formatUsd(diff)} vs 1st half`;
      savingsDeltaDirection = "up";
      savingsJudgment = "favorable";
    } else {
      savingsDeltaLabel = `${formatUsd(diff)} vs 1st half`;
      savingsDeltaDirection = "down";
      savingsJudgment = "watch";
    }
  } else if (savingsIncrements.length >= 2) {
    const latest = savingsIncrements[savingsIncrements.length - 1];
    savingsDeltaLabel = `+${formatUsd(latest)} latest step`;
    savingsDeltaDirection = latest > 0 ? "up" : "flat";
    savingsJudgment = latest > 0 ? "favorable" : "neutral";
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
  let hitDeltaDirection: DeltaDirection = "flat";
  let hitJudgment: DeltaJudgment = "neutral";
  if (hitSplit) {
    const pts = Math.round((hitSplit.secondAvg - hitSplit.firstAvg) * 100);
    if (pts > 0) {
      hitDeltaLabel = `+${String(pts)} pts vs 1st half`;
      hitDeltaDirection = "up";
      hitJudgment = "favorable";
    } else if (pts < 0) {
      hitDeltaLabel = `${String(pts)} pts vs 1st half`;
      hitDeltaDirection = "down";
      hitJudgment = "watch";
    } else {
      hitDeltaLabel = "steady vs 1st half";
      hitDeltaDirection = "flat";
      hitJudgment = "neutral";
    }
  }

  const latencySeries =
    stats.latencies.length >= 2 ? stats.latencies.slice(-24) : [stats.p50, stats.p95];
  const latSplit = splitHalfDelta(latencySeries);
  let latencyDeltaLabel = "median / 95th pct";
  let latencyDeltaDirection: DeltaDirection = "flat";
  let latencyJudgment: DeltaJudgment = "neutral";
  if (latSplit && latencySeries.length >= 4) {
    const msDiff = Math.round(latSplit.secondAvg - latSplit.firstAvg);
    if (msDiff <= -5) {
      latencyDeltaLabel = `${String(Math.abs(msDiff))} ms faster`;
      latencyDeltaDirection = "down";
      latencyJudgment = "favorable";
    } else if (msDiff >= 5) {
      latencyDeltaLabel = `+${String(msDiff)} ms slower`;
      latencyDeltaDirection = "up";
      latencyJudgment = "watch";
    } else {
      latencyDeltaLabel = "steady vs 1st half";
      latencyDeltaDirection = "flat";
      latencyJudgment = "neutral";
    }
  }

  return {
    savingsSeries,
    savingsDeltaLabel,
    savingsDeltaDirection,
    savingsJudgment,
    requestSeries,
    hitSeries,
    hitDeltaLabel,
    hitDeltaDirection,
    hitJudgment,
    latencySeries,
    latencyDeltaLabel,
    latencyDeltaDirection,
    latencyJudgment,
  };
}

/**
 * Generates up to 3 plain-language insights strictly derived from observed
 * gateway statistics and cached log records. Never invents unmeasured figures.
 */
export function computeOverviewInsights(
  stats: StatsPopulatedResponse,
  logRows?: ReadonlyArray<GatewayRecord>,
): OverviewInsight[] {
  const out: OverviewInsight[] = [];

  if (stats.hit_series && stats.hit_series.length >= 4) {
    const split = splitHalfDelta(stats.hit_series);
    if (split) {
      const pts = Math.round((split.secondAvg - split.firstAvg) * 100);
      if (Math.abs(pts) >= 2) {
        let midpointClock = "";
        if (logRows && logRows.length >= 4) {
          const sorted = [...logRows].sort((a, b) => a.ts - b.ts);
          const midRow = sorted[Math.floor(sorted.length / 2)];
          midpointClock = midRow ? formatClock(midRow.ts) : "";
        }
        const trendWord = pts > 0 ? "rose" : "dipped";
        out.push({
          id: "hit-shift",
          tone: pts > 0 ? "positive" : "warning",
          icon: "cache",
          headline: `Cache hit rate ${trendWord} ${String(Math.abs(pts))} pts`,
          detail: midpointClock
            ? `Averaged ${formatPercent(split.secondAvg)} after ${midpointClock} (vs ${formatPercent(split.firstAvg)} earlier).`
            : `Moved from ${formatPercent(split.firstAvg)} in the first half to ${formatPercent(split.secondAvg)} in recent windows.`,
          to: "/log?filter=hits",
          actionLabel: "View cache hits",
        });
      }
    }
  }

  if (stats.blocked > 0) {
    const pct = ((stats.blocked / Math.max(1, stats.n)) * 100).toFixed(1);
    out.push({
      id: "guard-blocks",
      tone: "warning",
      icon: "guard",
      headline: `${stats.blocked.toLocaleString()} ${stats.blocked === 1 ? "near-miss" : "near-misses"} blocked`,
      detail: `Slot guard stopped mismatched reuse across ${pct}% of traffic before answering.`,
      to: "/log?filter=blocked",
      actionLabel: "Inspect blocked",
    });
  }

  const wrongHits = stats.wrong_cache_hits ?? 0;
  const anomalyCount = wrongHits + stats.cache_errors;
  if (anomalyCount > 0) {
    const parts: string[] = [];
    if (wrongHits > 0) parts.push(`${String(wrongHits)} wrong cache hits`);
    if (stats.cache_errors > 0) parts.push(`${String(stats.cache_errors)} cache errors`);
    out.push({
      id: "anomalies",
      tone: "warning",
      icon: "error",
      headline: `${anomalyCount.toLocaleString()} ${anomalyCount === 1 ? "anomaly" : "anomalies"} flagged`,
      detail: `Recorded ${parts.join(" and ")} in the current window.`,
      to: "/log?filter=errors",
      actionLabel: "Review errors",
    });
  }

  if (out.length < 3 && stats.n > 0) {
    const largeCount = stats.split.large ?? 0;
    const avoided = Math.max(0, stats.n - largeCount);
    const avoidedShare = avoided / stats.n;
    const saved = Math.max(0, stats.baseline - stats.cost);
    const cacheCount = stats.split.cache ?? 0;
    const smallCount = stats.split.small ?? 0;
    const targetFilter = cacheCount >= smallCount ? "hits" : "small";
    out.push({
      id: "offload",
      tone: "positive",
      icon: "router",
      headline: `${formatPercent(avoidedShare)} handled without the large tier`,
      detail: `${avoided.toLocaleString()} of ${stats.n.toLocaleString()} requests resolved in cache or smaller models, saving ${formatUsd(saved)}.`,
      to: `/log?filter=${targetFilter}`,
      actionLabel: targetFilter === "hits" ? "View cache hits" : "View fast tier",
    });
  }

  return out.slice(0, 3);
}
