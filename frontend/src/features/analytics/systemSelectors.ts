import type { BenchmarksResponse } from "./schemas";
import {
  type ChartMeta,
  type DumbbellItem,
  formatMachineFootnote,
  formatShortDate,
  type LineSeries,
  type WhiskerGroup,
} from "./selectors";

export type SystemTransportFilter = "all" | "http" | "asgi";

export interface SystemTabData {
  measuredMeta: ChartMeta;
  rpsSeries: LineSeries[];
  p95Series: LineSeries[];
  httpBatchingGroups: WhiskerGroup[];
  efficiencySummary: string[];
  loadLoopbackBars: WhiskerGroup[];
  simMeta: ChartMeta;
  warmupSeries: LineSeries[];
  warmupMarkers: { x: number; label: string; tone?: LineSeries["tone"] }[];
  cacheSweepHitSeries: LineSeries[];
  cacheSweepWrongSeries: LineSeries[];
  strategyCostGroups: WhiskerGroup[];
  strategyAccGroups: WhiskerGroup[];
  trainingValAccSeries: LineSeries[];
  trainingLossSeries: LineSeries[];
  trainingValTestDumbbells: DumbbellItem[];
  trainingChosen: string | null;
}

/** Pure selector for Tab 4: measured concurrency/HTTP-batching vs clearly separated simulated results. */
export function selectSystemTabData(
  benchmarks: BenchmarksResponse | undefined,
  transport: SystemTransportFilter = "all",
): SystemTabData {
  const hb = benchmarks?.sources.http_batching;
  const hbData = hb?.data;
  const simSrc = benchmarks?.sources.simulated_eval;
  const sim = simSrc?.data;
  const trSrc = benchmarks?.sources.router_training;
  const tr = trSrc?.data;

  const measuredFootnote = formatMachineFootnote(
    hbData?.machine_specs ?? benchmarks?.machine_specs,
    ".venv/bin/python eval/bench_http_batching.py && .venv/bin/python eval/load_test.py",
  );
  const measuredMeta: ChartMeta = {
    badge: "Measured (live)",
    n: hb?.n ?? null,
    updatedAt: formatShortDate(hb?.updated_at),
    takeaway: null,
    footnote: measuredFootnote,
  };

  const simMeta: ChartMeta = {
    badge: "Simulated",
    n: simSrc?.n ?? sim?.n_requests ?? null,
    updatedAt: formatShortDate(simSrc?.updated_at ?? trSrc?.updated_at),
    takeaway: null,
    footnote: formatMachineFootnote(
      null,
      ".venv/bin/python eval/run_eval.py && .venv/bin/python eval/train_router.py",
    ),
  };

  const rpsSeries: LineSeries[] = [];
  const p95Series: LineSeries[] = [];
  const efficiencySummary: string[] = [];

  const allSeriesDefs = [
    {
      group: "asgi",
      container: hbData?.asgi?.sync,
      id: "asgi-sync",
      label: "ASGI sync loop",
      tone: "rose" as const,
      dashed: true,
    },
    {
      group: "asgi",
      container: hbData?.asgi?.pool,
      id: "asgi-pool",
      label: "ASGI pool + batch",
      tone: "teal" as const,
      dashed: false,
    },
    {
      group: "http",
      container: hbData?.modes?.sync,
      id: "http-sync",
      label: "HTTP 1-worker sync",
      tone: "amber" as const,
      dashed: true,
    },
    {
      group: "http",
      container: hbData?.modes?.pool,
      id: "http-pool",
      label: "HTTP 1-worker pool",
      tone: "violet" as const,
      dashed: false,
    },
  ];

  for (const spec of allSeriesDefs) {
    if (transport !== "all" && spec.group !== transport) continue;
    if (!spec.container) continue;
    const pts = Object.entries(spec.container)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([, row]) => row);
    if (pts.length === 0) continue;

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

    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first && last && first.throughput_rps > 0 && last.concurrency > first.concurrency) {
      const speedup = last.throughput_rps / first.throughput_rps;
      const ideal = last.concurrency / first.concurrency;
      const effPct = (speedup / ideal) * 100;
      efficiencySummary.push(
        `${spec.label}: ${speedup.toFixed(2)}x scaling (c=${String(first.concurrency)}→${String(last.concurrency)}, ${effPct.toFixed(1)}% parallel efficiency)`,
      );
    }
  }

  // HTTP vs ASGI sync vs pool grouped bar per concurrency level
  const barSource = transport === "asgi" ? hbData?.asgi : hbData?.modes;
  const httpBatchingGroups: WhiskerGroup[] = [];
  if (barSource?.sync || barSource?.pool) {
    const concKeys = Array.from(
      new Set([...Object.keys(barSource?.sync ?? {}), ...Object.keys(barSource?.pool ?? {})]),
    ).sort((a, b) => Number(a) - Number(b));
    for (const cKey of concKeys) {
      const sRow = barSource?.sync?.[cKey];
      const pRow = barSource?.pool?.[cKey];
      const items: WhiskerGroup["items"] = [];
      if (sRow) items.push({ label: "Sync loop", value: sRow.throughput_rps, tone: "amber" });
      if (pRow) {
        const gain =
          sRow && sRow.throughput_rps > 0
            ? `${(pRow.throughput_rps / sRow.throughput_rps).toFixed(2)}x vs sync`
            : undefined;
        items.push({
          label: "CPU pool",
          value: pRow.throughput_rps,
          tone: "teal",
          statusText: gain,
        });
      }
      if (items.length > 0) httpBatchingGroups.push({ group: `c=${cKey}`, items });
    }
  }

  const loadLoopbackBars: WhiskerGroup[] = (["load_c1", "load_c8", "load_c64"] as const)
    .map((k) => benchmarks?.sources[k]?.data?.results)
    .filter((r): r is NonNullable<typeof r> => Boolean(r))
    .map((r) => ({
      group: `c=${String(r.concurrency)} (n=${String(r.requests)})`,
      items: [
        { label: "Throughput req/s", value: r.throughput_rps, tone: "teal" },
        { label: "p95 ms", value: r.p95_ms ?? 0, tone: "indigo" },
      ],
    }));

  // Compute measured headline matching active transport without claiming "improves" on <1x ratios
  const primaryGroup = transport === "http" ? hbData?.modes : (hbData?.asgi ?? hbData?.modes);
  const primaryLabel = transport === "http" || !hbData?.asgi ? "HTTP 1-worker" : "ASGI";
  const sync64 = primaryGroup?.sync?.["64"]?.throughput_rps;
  const pool64 = primaryGroup?.pool?.["64"]?.throughput_rps;
  const httpSync64 = hbData?.modes?.sync?.["64"]?.throughput_rps;
  const httpPool64 = hbData?.modes?.pool?.["64"]?.throughput_rps;
  let measuredTakeaway: string | null = null;
  if (sync64 && pool64) {
    const ratio = pool64 / sync64;
    const verb = ratio >= 1 ? "raises" : "changes";
    const httpNote =
      transport === "all" && hbData?.asgi && httpSync64 && httpPool64
        ? ` (HTTP 1-worker loopback: ${httpSync64.toFixed(1)} -> ${httpPool64.toFixed(1)} req/s)`
        : "";
    measuredTakeaway = `At concurrency 64, CPU pool + micro-batching ${verb} ${primaryLabel} throughput from ${sync64.toFixed(1)} to ${pool64.toFixed(1)} req/s (${ratio.toFixed(2)}x)${httpNote}.`;
  }

  // Simulated section
  const warmupSeries: LineSeries[] = sim?.warmup
    ? [
        {
          id: "sim-warmup",
          label: "Cumulative cache hit rate",
          tone: "teal",
          kind: "area",
          points: sim.warmup.map((w) => ({ x: w.n, y: w.hit_rate * 100 })),
        },
      ]
    : [];
  const warmupMarkers = sim?.warmup
    ? [100, 1000, 3000]
        .map((target) => {
          const hit = sim.warmup?.find((w) => w.n === target);
          return hit
            ? {
                x: target,
                label: `${target.toLocaleString()} (${(hit.hit_rate * 100).toFixed(1)}%)`,
                tone: "teal" as const,
              }
            : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
    : [];

  const cacheSweepHitSeries: LineSeries[] = [];
  const cacheSweepWrongSeries: LineSeries[] = [];
  if (sim?.cache_sweep) {
    const { thresholds, guard, no_guard: noGuard } = sim.cache_sweep;
    if (guard) {
      cacheSweepHitSeries.push({
        id: "sweep-guard-hit",
        label: "With slot guard",
        tone: "teal",
        points: thresholds.map((th, i) => ({ x: th, y: (guard.hit_rate[i] ?? 0) * 100 })),
      });
      cacheSweepWrongSeries.push({
        id: "sweep-guard-wrong",
        label: "With slot guard",
        tone: "teal",
        points: thresholds.map((th, i) => ({ x: th, y: guard.wrong_hits[i] ?? 0 })),
      });
    }
    if (noGuard) {
      cacheSweepHitSeries.push({
        id: "sweep-noguard-hit",
        label: "No slot guard",
        tone: "amber",
        dashed: true,
        points: thresholds.map((th, i) => ({ x: th, y: (noGuard.hit_rate[i] ?? 0) * 100 })),
      });
      cacheSweepWrongSeries.push({
        id: "sweep-noguard-wrong",
        label: "No slot guard",
        tone: "rose",
        dashed: true,
        points: thresholds.map((th, i) => ({ x: th, y: noGuard.wrong_hits[i] ?? 0 })),
      });
    }
  }

  const strategyCostGroups: WhiskerGroup[] = [];
  const strategyAccGroups: WhiskerGroup[] = [];
  if (sim?.configs) {
    for (const [name, c] of Object.entries(sim.configs)) {
      const ms = sim.multi_seed?.[name];
      const short = name.replace(" model", "").replace(" (upper bound)", "");
      const tone = name.includes("slot guard")
        ? "teal"
        : name.includes("no guard")
          ? "rose"
          : "indigo";
      strategyCostGroups.push({
        group: short,
        items: [
          {
            label: "Cost $/1k",
            value: ms?.cost_per_1k ? ms.cost_per_1k.mean : c.cost_per_1k,
            ciLow: ms?.cost_per_1k?.min,
            ciHigh: ms?.cost_per_1k?.max,
            tone,
          },
        ],
      });
      strategyAccGroups.push({
        group: short,
        items: [
          {
            label: "Accuracy %",
            value: (ms?.accuracy ? ms.accuracy.mean : c.accuracy) * 100,
            ciLow: ms?.accuracy ? ms.accuracy.min * 100 : undefined,
            ciHigh: ms?.accuracy ? ms.accuracy.max * 100 : undefined,
            tone: name.includes("slot guard") ? "teal" : "violet",
          },
        ],
      });
    }
  }

  const trainingValAccSeries: LineSeries[] = [];
  const trainingLossSeries: LineSeries[] = [];
  const trainingValTestDumbbells: DumbbellItem[] = [];
  if (tr?.versions) {
    const vTones: Record<string, LineSeries["tone"]> = {
      "v1: n-grams + length/cue features": "rose",
      "v2: n-grams, no length features": "indigo",
      "v3: v2 + length augmentation": "teal",
    };
    for (const [vName, ver] of Object.entries(tr.versions)) {
      const short = vName.split(":")[0] ?? vName;
      const tone = vTones[vName] ?? "neutral";
      trainingValTestDumbbells.push({
        label: short,
        before: ver.val_accuracy * 100,
        after: ver.test_accuracy * 100,
        beforeLabel: "Val",
        afterLabel: "Test",
        statusText: vName === tr.chosen ? "chosen on val" : undefined,
        neutral: vName !== tr.chosen,
      });
      if (ver.history && ver.history.length > 0) {
        trainingValAccSeries.push({
          id: `${short}-acc`,
          label: short,
          tone,
          points: ver.history.map((h) => ({ x: h.epoch, y: h.val_acc * 100 })),
        });
        trainingLossSeries.push({
          id: `${short}-loss`,
          label: short,
          tone,
          dashed: vName !== tr.chosen,
          points: ver.history.map((h) => ({ x: h.epoch, y: h.loss })),
        });
      }
    }
  }

  const lg = sim?.configs?.["Always large model"];
  const gd = sim?.configs?.["Router + cache + slot guard"];
  const simTakeaway =
    lg && gd && lg.cost_per_1k > 0
      ? `In synthetic simulation (n=${String(sim?.n_requests ?? 3000)}), guarded routing lowers spend by ${(((lg.cost_per_1k - gd.cost_per_1k) / lg.cost_per_1k) * 100).toFixed(1)}% with ${(gd.cache_hit_rate * 100).toFixed(1)}% hits and ${String(gd.wrong_cache_hits ?? 0)} wrong hits.`
      : null;

  return {
    measuredMeta: { ...measuredMeta, takeaway: measuredTakeaway },
    rpsSeries,
    p95Series,
    httpBatchingGroups,
    efficiencySummary,
    loadLoopbackBars,
    simMeta: { ...simMeta, takeaway: simTakeaway },
    warmupSeries,
    warmupMarkers,
    cacheSweepHitSeries,
    cacheSweepWrongSeries,
    strategyCostGroups,
    strategyAccGroups,
    trainingValAccSeries,
    trainingLossSeries,
    trainingValTestDumbbells,
    trainingChosen: tr?.chosen ?? null,
  };
}
