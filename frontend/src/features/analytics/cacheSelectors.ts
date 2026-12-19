import type { BenchmarksResponse } from "./schemas";
import {
  type ChartMeta,
  computeParetoFrontier,
  type DumbbellItem,
  formatMachineFootnote,
  formatShortDate,
  type ScatterPoint,
  type WaterfallStep,
  type WhiskerGroup,
  wilsonCi95,
} from "./selectors";

export interface CacheFilter {
  embedder: string;
  guard: string;
}

export interface CacheConfigOption {
  key: string;
  embedder: string;
  stage: string;
  label: string;
  precisionPct: number;
  recallPct: number;
  f1Pct: number;
  wrongHits: number;
  p50Ms: number | null;
  p95Ms: number | null;
}

export interface CacheTabData {
  meta: ChartMeta;
  availableEmbedders: string[];
  precisionGroups: WhiskerGroup[];
  recallGroups: WhiskerGroup[];
  precisionTargetPct: number;
  guardWaterfall: WaterfallStep[];
  waterfallEmbedder: string | null;
  frontierPoints: ScatterPoint[];
  paretoFrontier: ScatterPoint[];
  greyZoneBars: WhiskerGroup[];
  p95Dumbbells: DumbbellItem[];
  allOptions: CacheConfigOption[];
  bestAtTarget: CacheConfigOption | null;
  bestOverall: CacheConfigOption | null;
  fastestConfig: CacheConfigOption | null;
}

const STAGE_ORDER = ["no_guard", "stage1_only", "stage2_only", "stage1+stage2"] as const;
const STAGE_LABELS: Record<string, string> = {
  no_guard: "No guard",
  stage1_only: "Stage 1",
  stage2_only: "Stage 2",
  "stage1+stage2": "Stage 1+2",
};
const STAGE_TONES = {
  no_guard: "neutral",
  stage1_only: "violet",
  stage2_only: "indigo",
  "stage1+stage2": "teal",
} as const;

/** Pure selector for Tab 2: held-out cache embedder & two-stage guard ablations. */
export function selectCacheTabData(
  benchmarks: BenchmarksResponse | undefined,
  filter: CacheFilter = { embedder: "all", guard: "all" },
): CacheTabData {
  const src = benchmarks?.sources.embedder_pairs;
  const data = src?.data;
  const baseMeta: ChartMeta = {
    badge: "Measured (public data)",
    n: src?.n ?? data?.n_test ?? null,
    updatedAt: formatShortDate(src?.updated_at),
    takeaway: null,
    footnote: formatMachineFootnote(
      benchmarks?.machine_specs,
      ".venv/bin/python eval/eval_embedders.py",
    ),
  };

  if (!data?.embedders) {
    return {
      meta: baseMeta,
      availableEmbedders: [],
      precisionGroups: [],
      recallGroups: [],
      precisionTargetPct: 99,
      guardWaterfall: [],
      waterfallEmbedder: null,
      frontierPoints: [],
      paretoFrontier: [],
      greyZoneBars: [],
      p95Dumbbells: [],
      allOptions: [],
      bestAtTarget: null,
      bestOverall: null,
      fastestConfig: null,
    };
  }

  const availableEmbedders = Object.keys(data.embedders);
  const precisionTargetPct =
    (Object.values(data.embedders).find((e) => e.selected?.min_precision_target !== undefined)
      ?.selected?.min_precision_target ?? 0.99) * 100;

  const precisionGroups: WhiskerGroup[] = [];
  const recallGroups: WhiskerGroup[] = [];
  const frontierPoints: ScatterPoint[] = [];
  const greyZoneBars: WhiskerGroup[] = [];
  const p95Dumbbells: DumbbellItem[] = [];
  const allOptions: CacheConfigOption[] = [];

  for (const [embName, entry] of Object.entries(data.embedders)) {
    const ab = entry.test_ablation;
    if (!ab) continue;

    for (const sk of STAGE_ORDER) {
      const m = ab[sk];
      if (!m) continue;
      allOptions.push({
        key: `${embName}::${sk}`,
        embedder: embName,
        stage: sk,
        label: `${embName} (${STAGE_LABELS[sk] ?? sk})`,
        precisionPct: m.precision * 100,
        recallPct: m.recall * 100,
        f1Pct: m.f1 * 100,
        wrongHits: m.wrong_hits,
        p50Ms: m.latency?.p50_ms ?? null,
        p95Ms: m.latency?.p95_ms ?? null,
      });
    }

    if (filter.embedder !== "all" && filter.embedder !== embName) continue;

    const pItems: WhiskerGroup["items"] = [];
    const rItems: WhiskerGroup["items"] = [];
    const gzItems: WhiskerGroup["items"] = [];

    for (const sk of STAGE_ORDER) {
      if (filter.guard !== "all" && filter.guard !== sk) continue;
      const m = ab[sk];
      if (!m) continue;
      const pCi =
        m.precision_ci95 ??
        (m.tp !== undefined && m.fp !== undefined ? wilsonCi95(m.tp, m.tp + m.fp) : null);
      const rCi =
        m.recall_ci95 ??
        (m.tp !== undefined && m.fn !== undefined ? wilsonCi95(m.tp, m.tp + m.fn) : null);
      const tone = STAGE_TONES[sk];
      const stageLabel = STAGE_LABELS[sk];

      pItems.push({
        label: stageLabel,
        value: m.precision * 100,
        ciLow: pCi ? pCi[0] * 100 : undefined,
        ciHigh: pCi ? pCi[1] * 100 : undefined,
        tone,
      });
      rItems.push({
        label: stageLabel,
        value: m.recall * 100,
        ciLow: rCi ? rCi[0] * 100 : undefined,
        ciHigh: rCi ? rCi[1] * 100 : undefined,
        tone,
      });
      if (typeof m.grey_zone_rate === "number" && sk !== "no_guard") {
        gzItems.push({
          label: stageLabel,
          value: m.grey_zone_rate * 100,
          tone,
        });
      }
      if (m.latency) {
        frontierPoints.push({
          id: `${embName}-${sk}`,
          label: `${embName} (${stageLabel})`,
          x: Math.max(0.01, m.latency.p50_ms),
          y: m.f1 * 100,
          radius: Math.max(4, Math.min(13, 4 + m.recall * 8)),
          tone,
          note: `${(m.precision * 100).toFixed(1)}% prec · ${(m.recall * 100).toFixed(1)}% rec · ${String(m.wrong_hits)} wrong`,
        });
      }
    }

    if (pItems.length) precisionGroups.push({ group: embName, items: pItems });
    if (rItems.length) recallGroups.push({ group: embName, items: rItems });
    if (gzItems.length) greyZoneBars.push({ group: embName, items: gzItems });

    if (ab.no_guard?.latency && ab["stage1+stage2"]?.latency) {
      p95Dumbbells.push({
        label: embName,
        before: ab.no_guard.latency.p95_ms,
        after: ab["stage1+stage2"].latency.p95_ms,
        beforeLabel: `${ab.no_guard.latency.p95_ms.toFixed(1)}ms no guard`,
        afterLabel: `${ab["stage1+stage2"].latency.p95_ms.toFixed(1)}ms Stage 1+2`,
        statusText: `+${(ab["stage1+stage2"].latency.p95_ms - ab.no_guard.latency.p95_ms).toFixed(1)} ms`,
        neutral: false,
      });
    }
  }

  // Pick best embedder for wrong-hits waterfall (respecting embedder filter if chosen)
  const wfCandidateNames = filter.embedder !== "all" ? [filter.embedder] : availableEmbedders;
  let wfBestName: string | null = null;
  let wfBestScore = -Infinity;
  for (const name of wfCandidateNames) {
    const ab = data.embedders[name]?.test_ablation;
    if (!ab?.no_guard || !ab["stage1+stage2"]) continue;
    const score =
      (ab["stage1+stage2"].precision * 100 >= precisionTargetPct ? 1000 : 0) +
      ab["stage1+stage2"].f1;
    if (score > wfBestScore) {
      wfBestScore = score;
      wfBestName = name;
    }
  }

  const guardWaterfall: WaterfallStep[] = [];
  if (wfBestName) {
    const ab = data.embedders[wfBestName].test_ablation!;
    const noG = ab.no_guard.wrong_hits;
    const s1 = ab.stage1_only?.wrong_hits ?? noG;
    const s12 = ab["stage1+stage2"].wrong_hits;
    guardWaterfall.push(
      { label: "No guard", delta: noG, kind: "start", tone: "neutral" },
      { label: "Stage 1 rules", delta: s1 - noG, kind: "delta", tone: "violet" },
      { label: "Stage 2 check", delta: s12 - s1, kind: "delta", tone: "indigo" },
      { label: "Remaining wrong", delta: s12, kind: "total", tone: "teal" },
    );
  }

  const bestAtTarget =
    allOptions
      .filter((o) => o.precisionPct >= precisionTargetPct)
      .sort((a, b) => b.f1Pct - a.f1Pct)[0] ?? null;
  const bestOverall = [...allOptions].sort((a, b) => b.f1Pct - a.f1Pct)[0] ?? null;
  const fastestConfig =
    allOptions
      .filter((o): o is CacheConfigOption & { p50Ms: number } => o.p50Ms !== null)
      .sort((a, b) => a.p50Ms - b.p50Ms)[0] ?? null;

  const summaryParts: string[] = [];
  if (bestAtTarget) {
    summaryParts.push(
      `Best meeting >=${precisionTargetPct.toFixed(0)}% precision target: ${bestAtTarget.label} (${bestAtTarget.precisionPct.toFixed(1)}% P, ${bestAtTarget.recallPct.toFixed(1)}% R)`,
    );
  } else if (bestOverall) {
    summaryParts.push(
      `Highest F1 (${bestOverall.f1Pct.toFixed(1)}%): ${bestOverall.label} at ${bestOverall.precisionPct.toFixed(1)}% P (below ${precisionTargetPct.toFixed(0)}% target)`,
    );
  }
  if (fastestConfig?.p50Ms !== null && fastestConfig) {
    summaryParts.push(
      `fastest median latency: ${fastestConfig.label} (${fastestConfig.p50Ms.toFixed(2)} ms p50)`,
    );
  }

  return {
    meta: {
      ...baseMeta,
      takeaway: summaryParts.length > 0 ? `${summaryParts.join("; ")}.` : null,
    },
    availableEmbedders,
    precisionGroups,
    recallGroups,
    precisionTargetPct,
    guardWaterfall,
    waterfallEmbedder: wfBestName,
    frontierPoints,
    paretoFrontier: computeParetoFrontier(frontierPoints, { minimizeX: true, maximizeY: true }),
    greyZoneBars,
    p95Dumbbells,
    allOptions,
    bestAtTarget,
    bestOverall,
    fastestConfig,
  };
}
