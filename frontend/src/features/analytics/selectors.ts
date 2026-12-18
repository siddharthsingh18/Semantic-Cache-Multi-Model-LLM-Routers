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
  tone: "teal" | "violet" | "indigo" | "amber" | "rose" | "neutral";
  note?: string;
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
