import type { GatewayConfigResponse, GatewayRecord, StatsResponse } from "../../lib/types";
import { isPopulatedStats } from "../../lib/types";
import { decimateMinMax } from "./analyticsStore";
import type { ChartMeta, HonestyBadge, LineSeries, StackedBin } from "./selectors";

export interface LiveTabData {
  meta: ChartMeta;
  hero: {
    savedUsd: number;
    savingsPct: number;
    hitRatePct: number;
    requests: number;
    sparkValues: number[];
    headline: string | null;
  };
  similarityBins: StackedBin[];
  similarityThresholdLabel: string | undefined;
  pHardBins: StackedBin[];
  routerThresholdLabel: string | undefined;
  tierShares: { cachePct: number; smallPct: number; largePct: number; total: number };
  latencyEcdfSeries: LineSeries[];
  latencyMarkers: { p50: number; p95: number } | null;
  cumCostSeries: LineSeries[];
  shadow: {
    estimate: number | null;
    ci95: [number, number] | null;
    sampleSize: number;
    dailySpendUsd: number | null;
    label: string | null;
    judgeLabel: string;
    humanAccuracy: number | null;
    humanSampleSize: number;
    humanCi95: [number, number] | null;
    agreementRate: number | null;
    agreementMatched: number;
    collecting: boolean;
  };
}

function buildEcdfPoints(values: number[]): { x: number; y: number }[] {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const raw = sorted.map((v, i) => ({
    x: Number(v.toFixed(2)),
    y: Number((((i + 1) / sorted.length) * 100).toFixed(2)),
  }));
  return decimateMinMax(raw, 2000);
}

/** Pure selector shaping live `/api/stats`, `/api/log?limit=200`, and `/api/config` into Tab 1 charts. */
export function selectLiveTabData(
  stats: StatsResponse | undefined,
  logs: ReadonlyArray<GatewayRecord>,
  config: GatewayConfigResponse | undefined,
): LiveTabData {
  const isSim = (config?.mode ?? "simulated") === "simulated";
  const badge: HonestyBadge = isSim ? "Simulated" : "Measured (live)";
  const pop = isPopulatedStats(stats) ? stats : null;

  const savedUsd = pop ? Math.max(0, pop.baseline - pop.cost) : 0;
  const savingsPct = pop ? pop.savings * 100 : 0;
  const hitRatePct = pop ? pop.hit_rate * 100 : 0;
  const requests = pop ? pop.n : 0;
  const sparkValues = pop?.hit_series ? [...pop.hit_series] : [];
  const headline = pop
    ? `Saved $${savedUsd.toFixed(4)} (${savingsPct.toFixed(1)}% vs always-large) across ${requests.toLocaleString()} requests at ${hitRatePct.toFixed(1)}% cache hit rate.`
    : null;

  const simBins: StackedBin[] = Array.from({ length: 10 }, (_, idx) => ({
    label: idx === 9 ? "0.9–1.0" : `0.${String(idx)}–.${String(idx + 1)}`,
    segments: [
      { key: "hit", label: "Cache hit", value: 0, tone: "teal" },
      { key: "blocked", label: "Blocked guard", value: 0, tone: "amber" },
      { key: "miss", label: "Cache miss", value: 0, tone: "indigo" },
    ],
  }));

  const pHardBins: StackedBin[] = ["0.0–.2", "0.2–.4", "0.4–.6", "0.6–.8", "0.8–1.0"].map(
    (label) => ({
      label,
      segments: [
        { key: "cache", label: "Cache", value: 0, tone: "teal" },
        { key: "small", label: "Small", value: 0, tone: "violet" },
        { key: "large", label: "Large", value: 0, tone: "indigo" },
      ],
    }),
  );

  const cacheLatencies: number[] = [];
  const modelLatencies: number[] = [];
  let cCount = 0;
  let sCount = 0;
  let lCount = 0;

  for (const row of logs) {
    if (row.model === "cache") cCount += 1;
    else if (row.model === "large") lCount += 1;
    else sCount += 1;

    if (Number.isFinite(row.latency_ms)) {
      if (row.cache_hit) cacheLatencies.push(row.latency_ms);
      else modelLatencies.push(row.latency_ms);
    }

    if (typeof row.p_hard === "number" && Number.isFinite(row.p_hard)) {
      const idx = Math.max(0, Math.min(4, Math.floor(row.p_hard * 5)));
      const tierKey = row.model === "cache" ? "cache" : row.model === "large" ? "large" : "small";
      const seg = pHardBins[idx].segments.find((s) => s.key === tierKey);
      if (seg) seg.value += 1;
    }

    if (typeof row.cache_similarity === "number" && Number.isFinite(row.cache_similarity)) {
      const idx = Math.max(0, Math.min(9, Math.floor(row.cache_similarity * 10)));
      const blocked = row.cache_reason === "blocked by slot guard";
      const key = row.cache_hit ? "hit" : blocked ? "blocked" : "miss";
      const seg = simBins[idx].segments.find((s) => s.key === key);
      if (seg) seg.value += 1;
    }
  }

  const hasSim = logs.some((r) => typeof r.cache_similarity === "number");
  const hasPHard = logs.some((r) => typeof r.p_hard === "number");

  const simTh = config?.cache_threshold;
  const similarityThresholdLabel =
    typeof simTh === "number"
      ? simBins[Math.max(0, Math.min(9, Math.floor(simTh * 10)))].label
      : undefined;
  const rTh = config?.router_threshold;
  const routerThresholdLabel =
    typeof rTh === "number"
      ? pHardBins[Math.max(0, Math.min(4, Math.floor(rTh * 5)))].label
      : undefined;

  const latencyEcdfSeries: LineSeries[] = [];
  if (cacheLatencies.length > 0) {
    latencyEcdfSeries.push({
      id: "lat-cache",
      label: "Cache hit",
      tone: "teal",
      points: buildEcdfPoints(cacheLatencies),
    });
  }
  if (modelLatencies.length > 0) {
    latencyEcdfSeries.push({
      id: "lat-model",
      label: "Model call",
      tone: "violet",
      dashed: true,
      points: buildEcdfPoints(modelLatencies),
    });
  }

  const cumCostSeries: LineSeries[] = [];
  if (pop && pop.cum_cost.length > 0 && pop.cum_base.length > 0) {
    const len = Math.min(pop.cum_cost.length, pop.cum_base.length);
    const basePts = decimateMinMax(
      Array.from({ length: len }, (_, i) => ({ x: i + 1, y: pop.cum_base[i] })),
      2000,
    );
    const gwPts = decimateMinMax(
      Array.from({ length: len }, (_, i) => ({
        x: i + 1,
        y: pop.cum_cost[i],
        ciLow: Math.min(pop.cum_cost[i], pop.cum_base[i]),
        ciHigh: Math.max(pop.cum_cost[i], pop.cum_base[i]),
      })),
      2000,
    );
    cumCostSeries.push(
      {
        id: "baseline-spend",
        label: "Always-large baseline",
        tone: "indigo",
        dashed: true,
        points: basePts,
      },
      {
        id: "gateway-spend",
        label: "Gateway spend (band = saved)",
        tone: "teal",
        kind: "area",
        points: gwPts,
      },
    );
  }

  const totalLogs = cCount + sCount + lCount;
  const sh = pop?.accuracy_estimate ?? null;
  const sampleSize = sh?.sample_size ?? 0;

  return {
    meta: { badge, n: pop?.n ?? null, updatedAt: null, takeaway: headline, footnote: null },
    hero: { savedUsd, savingsPct, hitRatePct, requests, sparkValues, headline },
    similarityBins: hasSim ? simBins : [],
    similarityThresholdLabel,
    pHardBins: hasPHard ? pHardBins : [],
    routerThresholdLabel,
    tierShares: {
      cachePct: totalLogs > 0 ? (cCount / totalLogs) * 100 : 0,
      smallPct: totalLogs > 0 ? (sCount / totalLogs) * 100 : 0,
      largePct: totalLogs > 0 ? (lCount / totalLogs) * 100 : 0,
      total: totalLogs,
    },
    latencyEcdfSeries,
    latencyMarkers: pop ? { p50: pop.p50, p95: pop.p95 } : null,
    cumCostSeries,
    shadow: {
      estimate: sh?.estimate ?? null,
      ci95: sh?.ci95 ?? null,
      sampleSize,
      dailySpendUsd: sh?.daily_spend_usd ?? null,
      label: sh?.label ?? null,
      judgeLabel: sh?.judge_label ?? "Judge estimate",
      humanAccuracy: sh?.human_labelled?.accuracy ?? null,
      humanSampleSize: sh?.human_labelled?.sample_size ?? 0,
      humanCi95: sh?.human_labelled?.ci95 ?? null,
      agreementRate: sh?.agreement?.agreement_rate ?? null,
      agreementMatched: sh?.agreement?.matched_samples ?? 0,
      collecting: sh?.estimate === null || sh?.estimate === undefined || sampleSize < 20,
    },
  };
}
