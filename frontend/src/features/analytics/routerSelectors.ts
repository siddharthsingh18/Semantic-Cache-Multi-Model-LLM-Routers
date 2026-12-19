import type { BenchmarksResponse } from "./schemas";
import {
  type ChartMeta,
  computeParetoFrontier,
  type DumbbellItem,
  formatMachineFootnote,
  formatShortDate,
  type LineSeries,
  type ScatterPoint,
  type WhiskerGroup,
} from "./selectors";

export interface RouterFilter {
  router: string;
  source: string;
}

export interface ForestItem {
  id: string;
  label: string;
  mean: number;
  ciLow: number;
  ciHigh: number;
  beatsRandom: boolean;
  statusText: string;
}

export interface RouterCompareOption {
  key: string;
  label: string;
  accuracyPct: number;
  accuracyCiPct: [number, number] | null;
  costPer1k: number;
  largeSharePct: number;
  brierScore: number | null;
  logLoss: number | null;
  beatsRandom: boolean | null;
}

export interface RouterTabData {
  meta: ChartMeta;
  availableRouters: string[];
  availableSources: string[];
  paretoPoints: ScatterPoint[];
  paretoFrontier: ScatterPoint[];
  paretoQuadrant: { x: number; y: number; bestLabel: string } | null;
  sweepAccuracySeries: LineSeries[];
  sweepCostSeries: LineSeries[];
  sweepThresholds: { x?: number; y?: number; label: string; tone?: LineSeries["tone"] }[];
  perSourceSmallMultiples: { title: string; groups: WhiskerGroup[] }[];
  calibrationBrierGroups: WhiskerGroup[];
  calibrationLogLossGroups: WhiskerGroup[];
  overfitNotes: string[];
  cascadeAccDumbbells: DumbbellItem[];
  cascadeCostDumbbells: DumbbellItem[];
  forestItems: ForestItem[];
  compareOptions: RouterCompareOption[];
  modelsInfo: { small: string; large: string } | null;
}

const ROUTER_KEYS = [
  "current_logreg",
  "embedding_logreg",
  "embedding_mlp",
  "pairwise_preference",
  "small_confidence",
] as const;

const STRATEGY_LABELS: Record<string, string> = {
  always_small: "Always small",
  always_large: "Always large",
  oracle: "Oracle",
  current_logreg: "Hash logreg",
  embedding_logreg: "MiniLM logreg",
  embedding_mlp: "MiniLM MLP",
  pairwise_preference: "Pairwise pref",
  small_confidence: "Small logprobs",
};

const ROUTER_TONES: Record<string, LineSeries["tone"]> = {
  current_logreg: "indigo",
  embedding_logreg: "teal",
  embedding_mlp: "violet",
  pairwise_preference: "amber",
  small_confidence: "neutral",
};

/** Pure selector for Tab 3: public QA router Pareto, threshold sweeps, CV calibration, cascade & vs-random forest. */
export function selectRouterTabData(
  benchmarks: BenchmarksResponse | undefined,
  filter: RouterFilter = { router: "all", source: "all" },
): RouterTabData {
  const src = benchmarks?.sources.public_router;
  const data = src?.data;
  const baseMeta: ChartMeta = {
    badge: data?.any_router_beats_random_with_ci ? "Measured (public data)" : "Experimental",
    n: src?.n ?? data?.splits?.test ?? null,
    updatedAt: formatShortDate(src?.updated_at),
    takeaway: null,
    footnote: formatMachineFootnote(
      benchmarks?.machine_specs,
      ".venv/bin/python eval/public_router_eval.py --n-per-source 400",
    ),
  };

  if (!data?.test_summary) {
    return {
      meta: baseMeta,
      availableRouters: [],
      availableSources: [],
      paretoPoints: [],
      paretoFrontier: [],
      paretoQuadrant: null,
      sweepAccuracySeries: [],
      sweepCostSeries: [],
      sweepThresholds: [],
      perSourceSmallMultiples: [],
      calibrationBrierGroups: [],
      calibrationLogLossGroups: [],
      overfitNotes: [],
      cascadeAccDumbbells: [],
      cascadeCostDumbbells: [],
      forestItems: [],
      compareOptions: [],
      modelsInfo: data?.models ?? null,
    };
  }

  const ts = data.test_summary;
  const availableRouters = ROUTER_KEYS.filter((k) => Boolean(ts[k]));
  const availableSources = Object.keys(data.per_source_test ?? {});
  const activeRouters =
    filter.router !== "all" &&
    availableRouters.includes(filter.router as (typeof ROUTER_KEYS)[number])
      ? [filter.router]
      : [...availableRouters];

  // Build Pareto scatter points including hollow matched random baselines
  const paretoPoints: ScatterPoint[] = [];
  for (const k of ["always_small", "always_large", "oracle", ...activeRouters]) {
    const m = ts[k];
    if (!m) continue;
    const beats = m.vs_random_diff_ci95?.beats_random_with_ci;
    const isBase = k === "always_small" || k === "always_large" || k === "oracle";
    paretoPoints.push({
      id: k,
      label: STRATEGY_LABELS[k] ?? k,
      x: m.cost_per_1k,
      y: m.accuracy * 100,
      xCi: m.cost_per_1k_ci95,
      yCi: m.accuracy_ci95 ? [m.accuracy_ci95[0] * 100, m.accuracy_ci95[1] * 100] : undefined,
      tone: k === "oracle" ? "teal" : isBase ? "indigo" : beats ? "violet" : "neutral",
      note: !isBase && beats === false ? "not distinguishable from random" : undefined,
    });
    if (!isBase) {
      const rand = ts[`random_at_${k}_share`];
      if (rand) {
        paretoPoints.push({
          id: `random_at_${k}_share`,
          label: `Random (${STRATEGY_LABELS[k] ?? k} share)`,
          x: rand.cost_per_1k,
          y: rand.accuracy * 100,
          hollow: true,
          tone: "neutral",
          note: `${(rand.large_share * 100).toFixed(0)}% large random baseline`,
        });
      }
    }
  }

  const anchorKey = activeRouters[0] ? `random_at_${activeRouters[0]}_share` : "";
  const anchorRand =
    ts[anchorKey] ?? ts.random_at_embedding_logreg_share ?? ts.random_at_current_logreg_share;
  const paretoQuadrant = anchorRand
    ? { x: anchorRand.cost_per_1k, y: anchorRand.accuracy * 100, bestLabel: "Better than random" }
    : null;

  // Frontier computed over real strategies (exclude hollow random markers from theoretical Pareto curve except baselines/routers)
  const nonRandomPts = paretoPoints.filter((p) => !p.hollow);
  const paretoFrontier = computeParetoFrontier(nonRandomPts, { minimizeX: true, maximizeY: true });

  // Threshold sweeps against threshold (Accuracy & Cost)
  const sweepAccuracySeries: LineSeries[] = [];
  const sweepCostSeries: LineSeries[] = [];
  const sweepThresholds: RouterTabData["sweepThresholds"] = [];

  for (const [mname, pts] of Object.entries(data.threshold_sweeps ?? {})) {
    if (filter.router !== "all" && filter.router !== mname) continue;
    const tone = ROUTER_TONES[mname] ?? "neutral";
    const label = STRATEGY_LABELS[mname] ?? mname;
    sweepAccuracySeries.push({
      id: `${mname}-acc`,
      label,
      tone,
      points: pts.map((p) => ({ x: p.threshold, y: p.accuracy * 100 })),
    });
    sweepCostSeries.push({
      id: `${mname}-cost`,
      label,
      tone,
      dashed: mname !== "embedding_logreg",
      points: pts.map((p) => ({ x: p.threshold, y: p.cost_per_1k })),
    });
    const chosenTh = ts[mname]?.threshold;
    if (typeof chosenTh === "number") {
      sweepThresholds.push({ x: chosenTh, label: `${label} τ=${chosenTh.toFixed(2)}`, tone });
    }
  }
  if (anchorRand) {
    sweepThresholds.push({
      y: anchorRand.accuracy * 100,
      label: `Random ${(anchorRand.accuracy * 100).toFixed(1)}%`,
      tone: "neutral",
    });
  }

  // Per-source SmallMultiples
  const perSourceSmallMultiples: RouterTabData["perSourceSmallMultiples"] = Object.entries(
    data.per_source_test ?? {},
  )
    .filter(([sourceName]) => filter.source === "all" || filter.source === sourceName)
    .map(([sourceName, map]) => ({
      title: sourceName,
      groups: ["always_small", ...activeRouters, "always_large"]
        .filter((k) => Boolean(map[k]))
        .map((k) => {
          const m = map[k];
          const beats = m.vs_random_diff_ci95?.beats_random_with_ci;
          return {
            group: STRATEGY_LABELS[k] ?? k,
            items: [
              {
                label: "Acc",
                value: m.accuracy * 100,
                ciLow: m.accuracy_ci95 ? m.accuracy_ci95[0] * 100 : undefined,
                ciHigh: m.accuracy_ci95 ? m.accuracy_ci95[1] * 100 : undefined,
                tone: beats ? "teal" : k === "always_large" ? "indigo" : "neutral",
                statusText: beats === false ? "not better than random" : undefined,
              },
            ],
          };
        }),
    }));

  // Calibration CV Brier & Log Loss + overfit annotations
  const calibrationBrierGroups: WhiskerGroup[] = [];
  const calibrationLogLossGroups: WhiskerGroup[] = [];
  const overfitNotes: string[] = [];

  for (const [mname, cal] of Object.entries(data.calibration_cv ?? {})) {
    if (filter.router !== "all" && filter.router !== mname) continue;
    const label = STRATEGY_LABELS[mname] ?? mname;
    if (cal.cv_brier) {
      calibrationBrierGroups.push({
        group: label,
        items: (["none", "platt", "isotonic"] as const)
          .filter((ck) => cal.cv_brier?.[ck] !== undefined)
          .map((ck) => ({
            label: ck,
            value: cal.cv_brier![ck],
            tone:
              ck === "isotonic" && cal.rejected_isotonic_overfit
                ? "rose"
                : ck === cal.chosen
                  ? "teal"
                  : "indigo",
            statusText:
              ck === "isotonic" && cal.rejected_isotonic_overfit ? "overfit rejected" : undefined,
          })),
      });
    }
    if (cal.cv_logloss) {
      calibrationLogLossGroups.push({
        group: label,
        items: (["none", "platt", "isotonic"] as const)
          .filter((ck) => cal.cv_logloss?.[ck] !== undefined)
          .map((ck) => ({
            label: ck,
            value: cal.cv_logloss![ck],
            tone:
              ck === "isotonic" && cal.rejected_isotonic_overfit
                ? "rose"
                : ck === cal.chosen
                  ? "teal"
                  : "indigo",
          })),
      });
    }
    if (cal.rejected_isotonic_overfit && typeof cal.isotonic_overfit_gap === "number") {
      overfitNotes.push(
        `${label}: isotonic overfit gap +${cal.isotonic_overfit_gap.toFixed(4)} CV logloss (rejected; chose ${cal.chosen})`,
      );
    }
  }

  // Cascade Accuracy & Cost Dumbbells
  const cascadeAccDumbbells: DumbbellItem[] = [];
  const cascadeCostDumbbells: DumbbellItem[] = [];
  for (const [mname, cas] of Object.entries(data.cascade_comparison ?? {})) {
    if (filter.router !== "all" && filter.router !== mname) continue;
    const label = STRATEGY_LABELS[mname] ?? mname;
    cascadeAccDumbbells.push({
      label,
      before: cas.single_shot.accuracy * 100,
      after: cas.cascade.accuracy * 100,
      beforeLabel: "Single-shot",
      afterLabel: "Cascade",
      statusText: cas.cascade_wins ? "cascade helps" : "cascade hurts (off)",
      neutral: !cas.cascade_wins,
    });
    cascadeCostDumbbells.push({
      label,
      before: cas.single_shot.cost_per_1k,
      after: cas.cascade.cost_per_1k,
      beforeLabel: "Single-shot",
      afterLabel: "Cascade",
      statusText: `$${cas.cascade.cost_per_1k.toFixed(2)}/1k`,
      neutral: !cas.cascade_wins,
    });
  }

  // Difference vs random forest
  const forestItems: ForestItem[] = [];
  for (const k of activeRouters) {
    const diff = ts[k]?.vs_random_diff_ci95;
    if (!diff) continue;
    const crossesZero = diff.ci_low <= 0 && diff.ci_high >= 0;
    const beats = Boolean(diff.beats_random_with_ci) && !crossesZero;
    forestItems.push({
      id: k,
      label: STRATEGY_LABELS[k] ?? k,
      mean: diff.mean_diff * 100,
      ciLow: diff.ci_low * 100,
      ciHigh: diff.ci_high * 100,
      beatsRandom: beats,
      statusText: beats ? "beats random (95% CI)" : "not distinguishable from random",
    });
  }

  const compareOptions: RouterCompareOption[] = [
    "always_small",
    ...availableRouters,
    "always_large",
    "oracle",
  ]
    .filter((k) => Boolean(ts[k]))
    .map((k) => {
      const m = ts[k];
      return {
        key: k,
        label: STRATEGY_LABELS[k] ?? k,
        accuracyPct: m.accuracy * 100,
        accuracyCiPct: m.accuracy_ci95
          ? [m.accuracy_ci95[0] * 100, m.accuracy_ci95[1] * 100]
          : null,
        costPer1k: m.cost_per_1k,
        largeSharePct: m.large_share * 100,
        brierScore: m.brier_score ?? null,
        logLoss: m.log_loss ?? null,
        beatsRandom: m.vs_random_diff_ci95?.beats_random_with_ci ?? null,
      };
    });

  const anyBeats = Boolean(data.any_router_beats_random_with_ci);
  const oracleAcc = ts.oracle ? (ts.oracle.accuracy * 100).toFixed(1) : "N/A";
  const takeaway = anyBeats
    ? `At least one tested router outperformed matched random routing (95% CI) on n=${String(data.splits?.test ?? 400)} QA prompts.`
    : `Across n=${String(data.splits?.test ?? 400)} held-out QA prompts, zero tested routers separated from matched random routing within 95% CIs (Oracle upper bound ${oracleAcc}%).`;

  return {
    meta: { ...baseMeta, takeaway },
    availableRouters: [...availableRouters],
    availableSources,
    paretoPoints,
    paretoFrontier,
    paretoQuadrant,
    sweepAccuracySeries,
    sweepCostSeries,
    sweepThresholds,
    perSourceSmallMultiples,
    calibrationBrierGroups,
    calibrationLogLossGroups,
    overfitNotes,
    cascadeAccDumbbells,
    cascadeCostDumbbells,
    forestItems,
    compareOptions,
    modelsInfo: data.models ?? null,
  };
}
