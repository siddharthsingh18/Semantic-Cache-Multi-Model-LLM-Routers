import type { GatewayConfigResponse, GatewayRecord, StatsResponse } from "../../lib/types";
import { isPopulatedStats } from "../../lib/types";
import type { BenchmarksResponse, MachineSpecs } from "./schemas";

export type HonestyBadge =
  "Simulated" | "Measured (public data)" | "Measured (live)" | "Experimental";

export interface ChartMeta {
  badge: HonestyBadge;
  n: number | null;
  updatedAt: string | null;
  takeaway: string | null;
  footnote: string | null;
}

export interface WhiskerItem {
  label: string;
  value: number;
  ciLow?: number;
  ciHigh?: number;
  tone: "teal" | "violet" | "indigo" | "amber" | "rose" | "neutral";
  statusText?: string;
}

export interface WhiskerGroup {
  group: string;
  items: WhiskerItem[];
}

export interface SeriesPoint {
  x: number;
  y: number;
  ciLow?: number;
  ciHigh?: number;
  secondaryY?: number;
  label?: string;
}

export interface LineSeries {
  id: string;
  label: string;
  tone: "teal" | "violet" | "indigo" | "amber" | "rose" | "neutral";
  kind?: "line" | "step" | "area";
  dashed?: boolean;
  secondaryAxis?: boolean;
  points: SeriesPoint[];
}

export interface ScatterPoint {
  id: string;
  label: string;
  x: number;
  y: number;
  xCi?: [number, number];
  yCi?: [number, number];
  radius?: number;
  hollow?: boolean;
  tone: "teal" | "violet" | "indigo" | "amber" | "rose" | "neutral";
  note?: string;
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

export interface WaterfallStep {
  label: string;
  delta: number;
  kind: "start" | "delta" | "total";
  tone: "teal" | "violet" | "indigo" | "amber" | "rose" | "neutral";
}

export interface DumbbellItem {
  label: string;
  before: number;
  after: number;
  beforeLabel: string;
  afterLabel: string;
  statusText?: string;
  neutral?: boolean;
}

export interface StackedBin {
  label: string;
  segments: {
    key: string;
    label: string;
    value: number;
    tone: "teal" | "violet" | "indigo" | "amber";
  }[];
}

/** Exact two-sided 95% Wilson score binomial confidence interval on [0, 1]. */
export function wilsonCi95(hits: number, total: number): [number, number] | null {
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(hits)) return null;
  const k = Math.max(0, Math.min(total, hits));
  const z = 1.959963984540054;
  const p = k / total;
  const denom = 1 + (z * z) / total;
  const center = (p + (z * z) / (2 * total)) / denom;
  const radius = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total)) / denom;
  return [
    Math.max(0, Number((center - radius).toFixed(4))),
    Math.min(1, Number((center + radius).toFixed(4))),
  ];
}

export function computeParetoFrontier<T extends { x: number; y: number }>(
  points: ReadonlyArray<T>,
  opts: { minimizeX?: boolean; maximizeY?: boolean } = {},
): T[] {
  const { minimizeX = true, maximizeY = true } = opts;
  const sorted = [...points].sort((a, b) => (minimizeX ? a.x - b.x : b.x - a.x));
  const out: T[] = [];
  let bestY = maximizeY ? -Infinity : Infinity;
  for (const pt of sorted) {
    const dominates = maximizeY ? pt.y >= bestY - 1e-12 : pt.y <= bestY + 1e-12;
    if (dominates) {
      out.push(pt);
      bestY = pt.y;
    }
  }
  return out;
}

export function formatMachineFootnote(
  specs: MachineSpecs | null | undefined,
  command?: string,
): string | null {
  const parts: string[] = [];
  if (specs?.cpu) {
    const cores = specs.cpu_cores ? ` (${String(specs.cpu_cores)} cores)` : "";
    const ram = specs.ram_gb ? ` · ${String(specs.ram_gb)} GB RAM` : "";
    const py = specs.python ? ` · Python ${specs.python}` : "";
    parts.push(`${specs.cpu}${cores}${ram}${py}`);
  }
  if (command) parts.push(`cmd: ${command}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function formatShortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(iso);
  return match ? match[1] : iso;
}

export interface LiveTelemetryPanels {
  meta: ChartMeta;
  costWaterfall: WaterfallStep[];
  pHardBins: StackedBin[];
  similarityScatter: ScatterPoint[];
  shadowEstimate: {
    estimate: number | null;
    ci95: [number, number] | null;
    sampleSize: number;
    dailySpendUsd: number | null;
    label: string | null;
  } | null;
}

export function selectLiveTelemetryPanels(
  stats: StatsResponse | undefined,
  logs: ReadonlyArray<GatewayRecord>,
  config: GatewayConfigResponse | undefined,
): LiveTelemetryPanels {
  const isSim = (config?.mode ?? "simulated") === "simulated";
  const badge: HonestyBadge = isSim ? "Simulated" : "Measured (live)";
  const pop = isPopulatedStats(stats) ? stats : null;

  const costWaterfall: WaterfallStep[] = [];
  if (pop) {
    const cacheShare = Math.min(1, Math.max(0, pop.hit_rate));
    const avoidedByCache = Math.max(0, (pop.baseline - pop.cost) * cacheShare);
    const avoidedByRouting = Math.max(0, pop.baseline - pop.cost - avoidedByCache);
    costWaterfall.push(
      { label: "Always large baseline", delta: pop.baseline, kind: "start", tone: "indigo" },
      { label: "Cache savings", delta: -avoidedByCache, kind: "delta", tone: "teal" },
      { label: "Small-tier savings", delta: -avoidedByRouting, kind: "delta", tone: "violet" },
      { label: "Gateway spend", delta: pop.cost, kind: "total", tone: "neutral" },
    );
  }

  const edges = [0, 0.2, 0.4, 0.6, 0.8, 1.01];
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
  const similarityScatter: ScatterPoint[] = [];

  for (let i = 0; i < logs.length; i += 1) {
    const row = logs[i];
    if (typeof row.p_hard === "number" && Number.isFinite(row.p_hard)) {
      const idx = Math.max(
        0,
        Math.min(
          4,
          edges.findIndex((_e, j) => row.p_hard! < edges[j + 1]),
        ),
      );
      const segKey = row.model === "cache" ? "cache" : row.model === "large" ? "large" : "small";
      const seg = pHardBins[idx].segments.find((s) => s.key === segKey);
      if (seg) seg.value += 1;
    }
    if (typeof row.cache_similarity === "number" && Number.isFinite(row.cache_similarity)) {
      const blocked = row.cache_reason === "blocked by slot guard";
      const tone = row.cache_hit ? "teal" : blocked ? "amber" : "indigo";
      similarityScatter.push({
        id: row.response_id || `log-${String(i)}`,
        label: row.cache_hit ? "Cache hit" : blocked ? "Guard blocked" : "Miss",
        x: row.cache_similarity,
        y: row.latency_ms,
        tone,
        note: row.cache_reason ?? undefined,
      });
    }
  }

  const sh = pop?.accuracy_estimate ?? null;
  const takeaway = pop
    ? `Across ${String(pop.n)} requests, cache hit rate is ${(pop.hit_rate * 100).toFixed(1)}% with ${(pop.savings * 100).toFixed(1)}% lower spend ($${pop.cost.toFixed(4)} vs $${pop.baseline.toFixed(4)}).`
    : null;

  return {
    meta: { badge, n: pop?.n ?? null, updatedAt: null, takeaway, footnote: null },
    costWaterfall,
    pHardBins,
    similarityScatter,
    shadowEstimate: sh
      ? {
          estimate: sh.estimate,
          ci95: sh.ci95,
          sampleSize: sh.sample_size,
          dailySpendUsd: sh.daily_spend_usd ?? null,
          label: sh.label ?? null,
        }
      : null,
  };
}

export interface CacheAblationPanels {
  meta: ChartMeta;
  precisionGroups: WhiskerGroup[];
  recallGroups: WhiskerGroup[];
  frontierPoints: ScatterPoint[];
  paretoFrontier: ScatterPoint[];
  wrongHitsDumbbell: DumbbellItem[];
}

export function selectCacheAblationPanels(
  benchmarks: BenchmarksResponse | undefined,
): CacheAblationPanels {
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
  if (!data) {
    return {
      meta: baseMeta,
      precisionGroups: [],
      recallGroups: [],
      frontierPoints: [],
      paretoFrontier: [],
      wrongHitsDumbbell: [],
    };
  }

  const stageOrder = ["no_guard", "stage1_only", "stage2_only", "stage1+stage2"] as const;
  const stageLabels: Record<string, string> = {
    no_guard: "No guard",
    stage1_only: "Stage 1",
    stage2_only: "Stage 2",
    "stage1+stage2": "Stage 1+2",
  };
  const stageTones: Record<string, WhiskerItem["tone"]> = {
    no_guard: "rose",
    stage1_only: "violet",
    stage2_only: "amber",
    "stage1+stage2": "teal",
  };

  const precisionGroups: WhiskerGroup[] = [];
  const recallGroups: WhiskerGroup[] = [];
  const frontierPoints: ScatterPoint[] = [];
  const wrongHitsDumbbell: DumbbellItem[] = [];

  for (const [embName, entry] of Object.entries(data.embedders)) {
    const ab = entry.test_ablation;
    if (!ab) continue;
    const pItems: WhiskerItem[] = [];
    const rItems: WhiskerItem[] = [];
    for (const sk of stageOrder) {
      const m = ab[sk];
      if (!m) continue;
      const pCi =
        m.precision_ci95 ??
        (m.tp !== undefined && m.fp !== undefined ? wilsonCi95(m.tp, m.tp + m.fp) : null);
      const rCi =
        m.recall_ci95 ??
        (m.tp !== undefined && m.fn !== undefined ? wilsonCi95(m.tp, m.tp + m.fn) : null);
      pItems.push({
        label: stageLabels[sk] ?? sk,
        value: m.precision * 100,
        ciLow: pCi ? pCi[0] * 100 : undefined,
        ciHigh: pCi ? pCi[1] * 100 : undefined,
        tone: stageTones[sk] ?? "neutral",
      });
      rItems.push({
        label: stageLabels[sk] ?? sk,
        value: m.recall * 100,
        ciLow: rCi ? rCi[0] * 100 : undefined,
        ciHigh: rCi ? rCi[1] * 100 : undefined,
        tone: stageTones[sk] ?? "neutral",
      });
      if (m.latency) {
        frontierPoints.push({
          id: `${embName}-${sk}`,
          label: `${embName} (${stageLabels[sk] ?? sk})`,
          x: m.latency.p50_ms,
          y: m.f1 * 100,
          tone: stageTones[sk] ?? "neutral",
          note: `${String(m.wrong_hits)} wrong hits`,
        });
      }
    }
    if (pItems.length) precisionGroups.push({ group: embName, items: pItems });
    if (rItems.length) recallGroups.push({ group: embName, items: rItems });
    if (ab.no_guard && ab["stage1+stage2"]) {
      wrongHitsDumbbell.push({
        label: embName,
        before: ab.no_guard.wrong_hits,
        after: ab["stage1+stage2"].wrong_hits,
        beforeLabel: `${String(ab.no_guard.wrong_hits)} wrong`,
        afterLabel: `${String(ab["stage1+stage2"].wrong_hits)} wrong`,
      });
    }
  }

  const ml = data.embedders["all-MiniLM-L6-v2"]?.test_ablation;
  const mlNo = ml?.no_guard;
  const mlFull = ml?.["stage1+stage2"];
  const ceFull = data.embedders["all-MiniLM-L6-v2+ms-marco-ce"]?.test_ablation?.["stage1+stage2"];
  let takeaway: string | null = null;
  if (mlNo && mlFull) {
    takeaway = `On all-MiniLM-L6-v2 (n=${String(data.n_test ?? 207)}), two-stage guards cut wrong hits from ${String(mlNo.wrong_hits)} to ${String(mlFull.wrong_hits)} (${(mlFull.precision * 100).toFixed(1)}% precision, ${(mlFull.recall * 100).toFixed(1)}% recall)${ceFull ? `; ms-marco-ce lowered recall to ${(ceFull.recall * 100).toFixed(1)}%` : ""}.`;
  }

  return {
    meta: { ...baseMeta, takeaway },
    precisionGroups,
    recallGroups,
    frontierPoints,
    paretoFrontier: computeParetoFrontier(frontierPoints, { minimizeX: true, maximizeY: true }),
    wrongHitsDumbbell,
  };
}

export interface PublicRouterPanels {
  meta: ChartMeta;
  accuracyBars: WhiskerGroup[];
  randomComparisonDumbbells: DumbbellItem[];
  paretoPoints: ScatterPoint[];
  paretoFrontier: ScatterPoint[];
  perSourceSmallMultiples: { source: string; groups: WhiskerGroup[] }[];
  calibrationBrierGroups: WhiskerGroup[];
  cascadeDumbbells: DumbbellItem[];
  thresholdSweepSeries: LineSeries[];
}

export function selectPublicRouterPanels(
  benchmarks: BenchmarksResponse | undefined,
): PublicRouterPanels {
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
      accuracyBars: [],
      randomComparisonDumbbells: [],
      paretoPoints: [],
      paretoFrontier: [],
      perSourceSmallMultiples: [],
      calibrationBrierGroups: [],
      cascadeDumbbells: [],
      thresholdSweepSeries: [],
    };
  }

  const ts = data.test_summary;
  const routerNames = [
    "current_logreg",
    "embedding_logreg",
    "embedding_mlp",
    "pairwise_preference",
    "small_confidence",
  ];
  const labels: Record<string, string> = {
    always_small: "Always small",
    always_large: "Always large",
    oracle: "Oracle",
    current_logreg: "Hash logreg",
    embedding_logreg: "MiniLM logreg",
    embedding_mlp: "MiniLM MLP",
    pairwise_preference: "Pairwise pref",
    small_confidence: "Small logprobs",
  };

  const accuracyBars: WhiskerGroup[] = ["always_small", ...routerNames, "always_large", "oracle"]
    .filter((k) => Boolean(ts[k]))
    .map((k) => {
      const m = ts[k];
      const beats = m.vs_random_diff_ci95?.beats_random_with_ci;
      const isRouter = routerNames.includes(k);
      const tone: WhiskerItem["tone"] =
        k === "oracle" ? "teal" : k.startsWith("always_") ? "indigo" : beats ? "violet" : "neutral";
      return {
        group: labels[k] ?? k,
        items: [
          {
            label: "Accuracy",
            value: m.accuracy * 100,
            ciLow: m.accuracy_ci95 ? m.accuracy_ci95[0] * 100 : undefined,
            ciHigh: m.accuracy_ci95 ? m.accuracy_ci95[1] * 100 : undefined,
            tone,
            statusText: isRouter && beats === false ? "not better than random" : undefined,
          },
        ],
      };
    });

  const randomComparisonDumbbells: DumbbellItem[] = routerNames
    .filter((k) => Boolean(ts[k] && ts[`random_at_${k}_share`]))
    .map((k) => {
      const r = ts[k];
      const rand = ts[`random_at_${k}_share`];
      const beats = Boolean(r.vs_random_diff_ci95?.beats_random_with_ci);
      return {
        label: labels[k] ?? k,
        before: rand.accuracy * 100,
        after: r.accuracy * 100,
        beforeLabel: `${(rand.accuracy * 100).toFixed(1)}% rand`,
        afterLabel: `${(r.accuracy * 100).toFixed(1)}% model`,
        statusText: beats ? "beats random (95% CI)" : "not better than random",
        neutral: !beats,
      };
    });

  const paretoPoints: ScatterPoint[] = ["always_small", ...routerNames, "always_large", "oracle"]
    .filter((k) => Boolean(ts[k]))
    .map((k) => {
      const m = ts[k];
      const beats = m.vs_random_diff_ci95?.beats_random_with_ci;
      return {
        id: k,
        label: labels[k] ?? k,
        x: m.cost_per_1k,
        y: m.accuracy * 100,
        xCi: m.cost_per_1k_ci95,
        yCi: m.accuracy_ci95 ? [m.accuracy_ci95[0] * 100, m.accuracy_ci95[1] * 100] : undefined,
        tone: k === "oracle" ? "teal" : beats ? "violet" : "neutral",
        note: beats === false ? "not better than random" : undefined,
      };
    });

  const perSourceSmallMultiples: PublicRouterPanels["perSourceSmallMultiples"] = Object.entries(
    data.per_source_test ?? {},
  ).map(([sourceName, map]) => ({
    source: sourceName,
    groups: [
      "always_small",
      "embedding_logreg",
      "pairwise_preference",
      "small_confidence",
      "always_large",
    ]
      .filter((k) => Boolean(map[k]))
      .map((k) => {
        const m = map[k];
        const beats = m.vs_random_diff_ci95?.beats_random_with_ci;
        return {
          group: labels[k] ?? k,
          items: [
            {
              label: "Acc",
              value: m.accuracy * 100,
              ciLow: m.accuracy_ci95 ? m.accuracy_ci95[0] * 100 : undefined,
              ciHigh: m.accuracy_ci95 ? m.accuracy_ci95[1] * 100 : undefined,
              tone: beats ? "teal" : "neutral",
              statusText: beats === false ? "not better than random" : undefined,
            },
          ],
        };
      }),
  }));

  const calibrationBrierGroups: WhiskerGroup[] = Object.entries(data.calibration_cv ?? {})
    .filter(([, cal]) => Boolean(cal.cv_brier))
    .map(([mname, cal]) => ({
      group: labels[mname] ?? mname,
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
    }));

  const cascadeDumbbells: DumbbellItem[] = Object.entries(data.cascade_comparison ?? {}).map(
    ([mname, cas]) => ({
      label: labels[mname] ?? mname,
      before: cas.single_shot.accuracy * 100,
      after: cas.cascade.accuracy * 100,
      beforeLabel: `${(cas.single_shot.accuracy * 100).toFixed(1)}% single`,
      afterLabel: `${(cas.cascade.accuracy * 100).toFixed(1)}% cascade`,
      statusText: cas.cascade_wins ? "cascade helps" : "cascade hurts (off default)",
      neutral: !cas.cascade_wins,
    }),
  );

  const sweepTones: Record<string, LineSeries["tone"]> = {
    current_logreg: "indigo",
    embedding_logreg: "teal",
    pairwise_preference: "violet",
  };
  const thresholdSweepSeries: LineSeries[] = Object.entries(data.threshold_sweeps ?? {}).map(
    ([mname, pts]) => ({
      id: mname,
      label: labels[mname] ?? mname,
      tone: sweepTones[mname] ?? "neutral",
      points: pts.map((p) => ({
        x: p.cost_per_1k,
        y: p.accuracy * 100,
        label: `th=${p.threshold.toFixed(2)}`,
      })),
    }),
  );

  const anyBeats = Boolean(data.any_router_beats_random_with_ci);
  const takeaway = anyBeats
    ? `At least one router beat random at equal large-model share (95% CI) on n=${String(data.splits?.test ?? 400)} test prompts.`
    : `None of the tested routers or logprob rules beat random routing within 95% bootstrap CIs (n=${String(data.splits?.test ?? 400)}; Oracle upper bound ${(ts.oracle?.accuracy ?? 0) * 100 > 0 ? `${(ts.oracle.accuracy * 100).toFixed(1)}%` : "N/A"}).`;

  return {
    meta: { ...baseMeta, takeaway },
    accuracyBars,
    randomComparisonDumbbells,
    paretoPoints,
    paretoFrontier: computeParetoFrontier(paretoPoints, { minimizeX: true, maximizeY: true }),
    perSourceSmallMultiples,
    calibrationBrierGroups,
    cascadeDumbbells,
    thresholdSweepSeries,
  };
}

export interface SimulatedPanels {
  meta: ChartMeta;
  strategyGroups: WhiskerGroup[];
  warmupSeries: LineSeries[];
  cacheSweepSeries: LineSeries[];
  trainingLossSeries: LineSeries[];
  trainingValTestDumbbells: DumbbellItem[];
}

export function selectSimulatedPanels(benchmarks: BenchmarksResponse | undefined): SimulatedPanels {
  const simSrc = benchmarks?.sources.simulated_eval;
  const sim = simSrc?.data;
  const trSrc = benchmarks?.sources.router_training;
  const tr = trSrc?.data;

  const baseMeta: ChartMeta = {
    badge: "Simulated",
    n: simSrc?.n ?? sim?.n_requests ?? null,
    updatedAt: formatShortDate(simSrc?.updated_at ?? trSrc?.updated_at),
    takeaway: null,
    footnote: formatMachineFootnote(null, ".venv/bin/python eval/run_eval.py"),
  };

  const strategyGroups: WhiskerGroup[] = [];
  if (sim?.configs) {
    for (const [name, c] of Object.entries(sim.configs)) {
      const ms = sim.multi_seed?.[name];
      const costRange = ms?.cost_per_1k;
      const accRange = ms?.accuracy;
      strategyGroups.push({
        group: name.replace(" model", "").replace(" (upper bound)", ""),
        items: [
          {
            label: "Cost $/1k",
            value: costRange ? costRange.mean : c.cost_per_1k,
            ciLow: costRange?.min,
            ciHigh: costRange?.max,
            tone: name.includes("slot guard")
              ? "teal"
              : name.includes("no guard")
                ? "rose"
                : "indigo",
          },
          {
            label: "Accuracy %",
            value: (accRange ? accRange.mean : c.accuracy) * 100,
            ciLow: accRange ? accRange.min * 100 : undefined,
            ciHigh: accRange ? accRange.max * 100 : undefined,
            tone: "violet",
          },
        ],
      });
    }
  }

  const warmupSeries: LineSeries[] = sim?.warmup
    ? [
        {
          id: "warmup",
          label: "Cumulative cache hit rate",
          tone: "teal",
          kind: "area",
          points: sim.warmup.map((w) => ({ x: w.n, y: w.hit_rate * 100 })),
        },
      ]
    : [];

  const cacheSweepSeries: LineSeries[] = [];
  if (sim?.cache_sweep) {
    const { thresholds, guard, no_guard: noGuard } = sim.cache_sweep;
    if (guard) {
      cacheSweepSeries.push({
        id: "guard-hit",
        label: "With slot guard: hit %",
        tone: "teal",
        points: thresholds.map((th, i) => ({ x: th, y: (guard.hit_rate[i] ?? 0) * 100 })),
      });
      cacheSweepSeries.push({
        id: "guard-wrong",
        label: "With slot guard: wrong hits",
        tone: "teal",
        dashed: true,
        secondaryAxis: true,
        points: thresholds.map((th, i) => ({ x: th, y: guard.wrong_hits[i] ?? 0 })),
      });
    }
    if (noGuard) {
      cacheSweepSeries.push({
        id: "noguard-hit",
        label: "No guard: hit %",
        tone: "amber",
        points: thresholds.map((th, i) => ({ x: th, y: (noGuard.hit_rate[i] ?? 0) * 100 })),
      });
      cacheSweepSeries.push({
        id: "noguard-wrong",
        label: "No guard: wrong hits",
        tone: "rose",
        dashed: true,
        secondaryAxis: true,
        points: thresholds.map((th, i) => ({ x: th, y: noGuard.wrong_hits[i] ?? 0 })),
      });
    }
  }

  const trainingLossSeries: LineSeries[] = [];
  const trainingValTestDumbbells: DumbbellItem[] = [];
  if (tr?.versions) {
    const vTones: Record<string, LineSeries["tone"]> = {
      "v1: n-grams + length/cue features": "rose",
      "v2: n-grams, no length features": "indigo",
      "v3: v2 + length augmentation": "teal",
    };
    for (const [vName, ver] of Object.entries(tr.versions)) {
      const shortName = vName.split(":")[0] ?? vName;
      trainingValTestDumbbells.push({
        label: shortName,
        before: ver.val_accuracy * 100,
        after: ver.test_accuracy * 100,
        beforeLabel: `${(ver.val_accuracy * 100).toFixed(1)}% val`,
        afterLabel: `${(ver.test_accuracy * 100).toFixed(1)}% test`,
        statusText: vName === tr.chosen ? "selected on val" : undefined,
        neutral: vName !== tr.chosen,
      });
      if (ver.history && ver.history.length > 0) {
        trainingLossSeries.push({
          id: shortName,
          label: `${shortName} val acc`,
          tone: vTones[vName] ?? "neutral",
          points: ver.history.map((h) => ({ x: h.epoch, y: h.val_acc * 100 })),
        });
      }
    }
  }

  const lg = sim?.configs?.["Always large model"];
  const gd = sim?.configs?.["Router + cache + slot guard"];
  const takeaway =
    lg && gd && lg.cost_per_1k > 0
      ? `In simulation, Router + cache + slot guard cuts spend by ${(((lg.cost_per_1k - gd.cost_per_1k) / lg.cost_per_1k) * 100).toFixed(1)}% ($${lg.cost_per_1k.toFixed(2)} -> $${gd.cost_per_1k.toFixed(2)}/1k) at ${(gd.cache_hit_rate * 100).toFixed(1)}% hits and ${String(gd.wrong_cache_hits ?? 0)} wrong hits.`
      : null;

  return {
    meta: { ...baseMeta, takeaway },
    strategyGroups,
    warmupSeries,
    cacheSweepSeries,
    trainingLossSeries,
    trainingValTestDumbbells,
  };
}

export interface ThroughputPanels {
  meta: ChartMeta;
  rpsSeries: LineSeries[];
  p95Series: LineSeries[];
  simLoopbackGroups: WhiskerGroup[];
}

export function selectThroughputPanels(
  benchmarks: BenchmarksResponse | undefined,
): ThroughputPanels {
  const hb = benchmarks?.sources.http_batching;
  const hbData = hb?.data;
  const footnote = formatMachineFootnote(
    hbData?.machine_specs ?? benchmarks?.machine_specs,
    ".venv/bin/python eval/bench_http_batching.py && .venv/bin/python eval/load_test.py",
  );
  const baseMeta: ChartMeta = {
    badge: "Measured (live)",
    n: hb?.n ?? null,
    updatedAt: formatShortDate(hb?.updated_at),
    takeaway: null,
    footnote,
  };

  const rpsSeries: LineSeries[] = [];
  const p95Series: LineSeries[] = [];
  const mapEntries = [
    {
      container: hbData?.asgi?.sync,
      id: "asgi-sync",
      label: "ASGI sync loop",
      tone: "rose" as const,
      dashed: true,
    },
    {
      container: hbData?.asgi?.pool,
      id: "asgi-pool",
      label: "ASGI CPU pool+batch",
      tone: "teal" as const,
      dashed: false,
    },
    {
      container: hbData?.modes?.sync,
      id: "http-sync",
      label: "HTTP 1-worker sync",
      tone: "amber" as const,
      dashed: true,
    },
    {
      container: hbData?.modes?.pool,
      id: "http-pool",
      label: "HTTP 1-worker pool",
      tone: "violet" as const,
      dashed: false,
    },
  ];
  for (const spec of mapEntries) {
    if (!spec.container) continue;
    const pts = Object.entries(spec.container)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([, row]) => row);
    if (!pts.length) continue;
    rpsSeries.push({
      id: spec.id,
      label: spec.label,
      tone: spec.tone,
      dashed: spec.dashed,
      points: pts.map((r) => ({ x: r.concurrency, y: r.throughput_rps })),
    });
    p95Series.push({
      id: `${spec.id}-p95`,
      label: spec.label,
      tone: spec.tone,
      dashed: spec.dashed,
      points: pts.map((r) => ({ x: r.concurrency, y: r.p95_ms ?? 0 })),
    });
  }

  const simLoopbackGroups: WhiskerGroup[] = (["load_c1", "load_c8", "load_c64"] as const)
    .map((k) => benchmarks?.sources[k]?.data?.results)
    .filter((r): r is NonNullable<typeof r> => Boolean(r))
    .map((r) => ({
      group: `c=${String(r.concurrency)} (n=${String(r.requests)})`,
      items: [
        { label: "req/s", value: r.throughput_rps, tone: "teal" },
        { label: "p95 ms", value: r.p95_ms ?? 0, tone: "indigo" },
      ],
    }));

  const asgiSync64 = hbData?.asgi?.sync?.["64"]?.throughput_rps;
  const asgiPool64 = hbData?.asgi?.pool?.["64"]?.throughput_rps;
  const httpPool64 = hbData?.modes?.pool?.["64"]?.throughput_rps;
  const takeaway =
    asgiSync64 && asgiPool64
      ? `At c=64 with all-MiniLM-L6-v2, bounded CPU batching lifts ASGI throughput ${(asgiPool64 / asgiSync64).toFixed(2)}x (${asgiSync64.toFixed(1)} -> ${asgiPool64.toFixed(1)} req/s)${httpPool64 ? `; single-worker HTTP loopback reaches ${httpPool64.toFixed(1)} req/s` : ""}.`
      : null;

  return {
    meta: { ...baseMeta, takeaway },
    rpsSeries,
    p95Series,
    simLoopbackGroups,
  };
}
