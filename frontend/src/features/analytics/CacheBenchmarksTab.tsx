import { useEffect, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "../../components/Button";
import {
  ChartCard,
  DumbbellChart,
  ScatterFrontier,
  WaterfallChart,
  WhiskerBarChart,
} from "../../components/analytics";
import { useBenchmarks } from "../../lib/routeQueries";
import styles from "./AnalyticsPage.module.css";
import {
  AnalyticsHeroCard,
  ComparePanel,
  DeferredBelowFold,
  FilterChipsRow,
} from "./AnalyticsShared";
import { markAnalyticsTabSeen } from "./analyticsStore";
import { selectCacheTabData } from "./cacheSelectors";

const GUARD_FILTER_OPTIONS = [
  { value: "all", label: "All guards" },
  { value: "no_guard", label: "No guard" },
  { value: "stage1_only", label: "Stage 1" },
  { value: "stage2_only", label: "Stage 2" },
  { value: "stage1+stage2", label: "Stage 1+2" },
];

/** Tab 2: Held-out cache pair precision/recall, two-stage guard waterfall, Pareto frontier, and Compare view. */
export function CacheBenchmarksTab() {
  const benchmarks = useBenchmarks();
  const [params, setParams] = useSearchParams();

  useEffect(() => () => markAnalyticsTabSeen("cache"), []);

  const embedder = params.get("embedder") ?? "all";
  const guard = params.get("guard") ?? "all";
  const compareOpen = params.get("compare") === "1";

  const view = useMemo(
    () => selectCacheTabData(benchmarks.data, { embedder, guard }),
    [benchmarks.data, embedder, guard],
  );

  const setParam = (key: string, val: string, defaultVal = "all") => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (val === defaultVal) next.delete(key);
        else next.set(key, val);
        return next;
      },
      { replace: true },
    );
  };

  const defaultKeyA = view.allOptions[0]?.key ?? "";
  const defaultKeyB =
    view.allOptions.find((o) => o.key !== defaultKeyA && o.stage === "stage1+stage2")?.key ??
    view.allOptions[1]?.key ??
    defaultKeyA;
  const keyA = params.get("compareA") ?? defaultKeyA;
  const keyB = params.get("compareB") ?? defaultKeyB;

  const optA = view.allOptions.find((o) => o.key === keyA);
  const optB = view.allOptions.find((o) => o.key === keyB);
  const compareRows = useMemo(() => {
    if (!optA || !optB) return [];
    const diffNum = (a: number, b: number, unit: string, dp = 1) => {
      const d = b - a;
      return `${d > 0 ? "+" : ""}${d.toFixed(dp)}${unit}`;
    };
    return [
      {
        metric: "Precision",
        valueA: `${optA.precisionPct.toFixed(1)}%`,
        valueB: `${optB.precisionPct.toFixed(1)}%`,
        delta: diffNum(optA.precisionPct, optB.precisionPct, " pp"),
      },
      {
        metric: "Recall",
        valueA: `${optA.recallPct.toFixed(1)}%`,
        valueB: `${optB.recallPct.toFixed(1)}%`,
        delta: diffNum(optA.recallPct, optB.recallPct, " pp"),
      },
      {
        metric: "F1",
        valueA: `${optA.f1Pct.toFixed(1)}%`,
        valueB: `${optB.f1Pct.toFixed(1)}%`,
        delta: diffNum(optA.f1Pct, optB.f1Pct, " pp"),
      },
      {
        metric: "Wrong hits",
        valueA: String(optA.wrongHits),
        valueB: String(optB.wrongHits),
        delta: diffNum(optA.wrongHits, optB.wrongHits, "", 0),
      },
      {
        metric: "p50 latency",
        valueA: optA.p50Ms !== null ? `${optA.p50Ms.toFixed(2)} ms` : "—",
        valueB: optB.p50Ms !== null ? `${optB.p50Ms.toFixed(2)} ms` : "—",
        delta:
          optA.p50Ms !== null && optB.p50Ms !== null
            ? diffNum(optA.p50Ms, optB.p50Ms, " ms", 2)
            : "—",
      },
    ];
  }, [optA, optB]);

  const sourceWarning = benchmarks.data?.sources.embedder_pairs.error;
  const srcError = benchmarks.error ?? (sourceWarning ? new Error(sourceWarning) : null);
  const isLoading = benchmarks.isLoading && !benchmarks.data;
  const bestHero = view.bestAtTarget ?? view.bestOverall ?? null;

  return (
    <div className={styles.tabPanel}>
      <AnalyticsHeroCard
        badge={view.meta.badge}
        headline={view.meta.takeaway}
        label="Held-out cache quality (held-out pairs)"
        metric={bestHero ? `${bestHero.precisionPct.toFixed(1)}%` : "—"}
        n={view.meta.n}
        tint="teal"
        unit={bestHero ? `precision (${bestHero.label})` : "no pair metrics"}
        updatedAt={view.meta.updatedAt}
      />

      <div className={styles.filterBar}>
        <FilterChipsRow
          label="Embedder"
          onChange={(v) => setParam("embedder", v)}
          options={[
            { value: "all", label: "All embedders" },
            ...view.availableEmbedders.map((e) => ({ value: e, label: e })),
          ]}
          value={embedder}
        />
        <FilterChipsRow
          label="Guard"
          onChange={(v) => setParam("guard", v)}
          options={GUARD_FILTER_OPTIONS}
          value={guard}
        />
        <Button
          aria-pressed={compareOpen}
          onClick={() => setParam("compare", compareOpen ? "0" : "1", "0")}
          variant={compareOpen ? "primary" : "ghost"}
        >
          {compareOpen ? "Hide compare" : "Compare 2"}
        </Button>
      </div>

      {compareOpen && (
        <ComparePanel
          keyA={keyA}
          keyB={keyB}
          onChangeA={(k) => setParam("compareA", k, "")}
          onChangeB={(k) => setParam("compareB", k, "")}
          options={view.allOptions.map((o) => ({ key: o.key, label: o.label }))}
          rows={compareRows}
          title="Cache configuration comparison"
        />
      )}

      <div className={styles.bentoGrid}>
        <div className={styles.span6}>
          <DeferredBelowFold frames={1}>
            <ChartCard
              badge={view.meta.badge}
              csv={{
                filename: "cache-precision-ci.csv",
                headers: ["Embedder", "Guard", "Precision %", "CI Low", "CI High"],
                rows: view.precisionGroups.flatMap((g) =>
                  g.items.map((it) => [
                    g.group,
                    it.label,
                    it.value.toFixed(2),
                    it.ciLow ?? "",
                    it.ciHigh ?? "",
                  ]),
                ),
              }}
              empty={view.precisionGroups.length === 0}
              emptyDescription="No held-out precision ablations available in eval/embedder_results.json."
              error={srcError}
              footnote={view.meta.footnote}
              howToRead="Cache hit precision with 95% Wilson confidence whiskers. Dashed target marks the 99% precision gate."
              loading={isLoading}
              n={view.meta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="cache"
              takeaway={
                view.bestAtTarget
                  ? `${view.bestAtTarget.label} clears the ${view.precisionTargetPct.toFixed(0)}% precision target at ${view.bestAtTarget.precisionPct.toFixed(1)}% precision and ${view.bestAtTarget.recallPct.toFixed(1)}% recall.`
                  : "No configuration met the 99% held-out precision target cleanly."
              }
              title="Cache hit precision by guard stage"
              updatedAt={view.meta.updatedAt}
            >
              <WhiskerBarChart
                ariaLabel="Cache hit precision with 95% CIs"
                baseline={{
                  label: `${view.precisionTargetPct.toFixed(0)}% target`,
                  value: view.precisionTargetPct,
                }}
                groups={view.precisionGroups}
                yDomain={[0, 100]}
                yUnit="%"
              />
            </ChartCard>
          </DeferredBelowFold>
        </div>

        <div className={styles.span6}>
          <DeferredBelowFold frames={3}>
            <ChartCard
              badge={view.meta.badge}
              csv={{
                filename: "cache-recall-ci.csv",
                headers: ["Embedder", "Guard", "Recall %", "CI Low", "CI High"],
                rows: view.recallGroups.flatMap((g) =>
                  g.items.map((it) => [
                    g.group,
                    it.label,
                    it.value.toFixed(2),
                    it.ciLow ?? "",
                    it.ciHigh ?? "",
                  ]),
                ),
              }}
              empty={view.recallGroups.length === 0}
              emptyDescription="No recall ablations found."
              error={srcError}
              footnote={view.meta.footnote}
              howToRead="Share of true paraphrase pairs correctly served by the semantic cache, with 95% confidence intervals."
              loading={isLoading}
              n={view.meta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="cache"
              takeaway={
                view.fastestConfig?.p50Ms !== null && view.fastestConfig
                  ? `Fastest median configuration: ${view.fastestConfig.label} at ${view.fastestConfig.p50Ms.toFixed(2)} ms p50.`
                  : null
              }
              title="Paraphrase recall by guard stage"
              updatedAt={view.meta.updatedAt}
            >
              <WhiskerBarChart
                ariaLabel="Paraphrase recall with 95% CIs"
                groups={view.recallGroups}
                yDomain={[0, 100]}
                yUnit="%"
              />
            </ChartCard>
          </DeferredBelowFold>
        </div>

        <div className={styles.span6}>
          <DeferredBelowFold frames={5}>
            <ChartCard
              badge={view.meta.badge}
              csv={{
                filename: "guard-waterfall.csv",
                headers: ["Stage", "Kind", "Delta / Count"],
                rows: view.guardWaterfall.map((s) => [s.label, s.kind, s.delta]),
              }}
              empty={view.guardWaterfall.length === 0}
              emptyDescription="Waterfall requires no_guard and stage1+stage2 runs."
              error={srcError}
              howToRead="Follows wrong cache hits from unguarded semantic match through deterministic Stage 1 slot rules and Stage 2 verification."
              loading={isLoading}
              n={view.meta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="cache"
              takeaway={
                view.guardWaterfall.length >= 4
                  ? `On ${view.waterfallEmbedder ?? "best embedder"}, wrong hits drop from ${String(view.guardWaterfall[0].delta)} to ${String(view.guardWaterfall[3].delta)} across guard stages.`
                  : null
              }
              title={`Wrong-hit reduction (${view.waterfallEmbedder ?? "best"})`}
              updatedAt={view.meta.updatedAt}
            >
              <WaterfallChart
                ariaLabel="Wrong cache hits eliminated per guard stage"
                steps={view.guardWaterfall}
                valueFormat={(v) => String(Math.round(v))}
                yLabel="Wrong hits"
              />
            </ChartCard>
          </DeferredBelowFold>
        </div>

        <div className={styles.span6}>
          <DeferredBelowFold frames={7}>
            <ChartCard
              badge={view.meta.badge}
              csv={{
                filename: "cache-frontier.csv",
                headers: ["Configuration", "p50 ms", "F1 %", "Note"],
                rows: view.frontierPoints.map((p) => [p.label, p.x, p.y.toFixed(2), p.note ?? ""]),
              }}
              empty={view.frontierPoints.length === 0}
              emptyDescription="Latency measurements unavailable."
              error={srcError}
              howToRead="Log median query latency (x) vs F1 score (y); bubble size scales with paraphrase recall and dashed line joins the Pareto frontier."
              loading={isLoading}
              n={view.meta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="cache"
              takeaway={`${String(view.paretoFrontier.length)} configuration(s) sit on the latency–F1 Pareto frontier.`}
              title="Latency vs F1 frontier (size = recall)"
              updatedAt={view.meta.updatedAt}
            >
              <ScatterFrontier
                ariaLabel="Cache embedder latency vs F1 Pareto frontier"
                frontier={view.paretoFrontier}
                points={view.frontierPoints}
                xFormat={(v) => `${v.toFixed(1)} ms`}
                xLabel="p50 latency (ms, log scale)"
                xScale="log"
                yFormat={(v) => `${v.toFixed(1)}%`}
                yLabel="F1 score (%)"
              />
            </ChartCard>
          </DeferredBelowFold>
        </div>

        <div className={styles.span6}>
          <DeferredBelowFold frames={9}>
            <ChartCard
              badge={view.meta.badge}
              empty={view.p95Dumbbells.length === 0}
              error={srcError}
              howToRead="Shows p95 tail latency change between unguarded cosine lookup and full two-stage guard verification."
              loading={isLoading}
              n={view.meta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="cache"
              title="Guard tail latency impact (p95 ms)"
              updatedAt={view.meta.updatedAt}
            >
              <DumbbellChart
                ariaLabel="p95 latency impact from two-stage guard"
                items={view.p95Dumbbells}
                valueFormat={(v) => `${v.toFixed(1)}`}
                xLabel="p95 latency (ms)"
              />
            </ChartCard>
          </DeferredBelowFold>
        </div>

        <div className={styles.span6}>
          <DeferredBelowFold frames={11}>
            <ChartCard
              badge={view.meta.badge}
              empty={view.greyZoneBars.length === 0}
              error={srcError}
              footnote={view.meta.footnote}
              howToRead="Share of held-out queries falling in the grey zone [threshold, threshold + 0.25] requiring Stage 2 verification."
              loading={isLoading}
              n={view.meta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="cache"
              title="Grey-zone trigger rate (%)"
              updatedAt={view.meta.updatedAt}
            >
              <WhiskerBarChart
                ariaLabel="Grey-zone verification rate per embedder"
                groups={view.greyZoneBars}
                yUnit="%"
              />
            </ChartCard>
          </DeferredBelowFold>
        </div>
      </div>
    </div>
  );
}
