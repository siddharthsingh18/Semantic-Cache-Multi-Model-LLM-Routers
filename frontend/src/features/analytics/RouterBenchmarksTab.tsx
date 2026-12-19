import { useEffect, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "../../components/Button";
import {
  ChartCard,
  DumbbellChart,
  ForestPlot,
  MultiSeriesChart,
  ScatterFrontier,
  SmallMultiples,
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
import { selectRouterTabData } from "./routerSelectors";

const ROUTER_LABELS: Record<string, string> = {
  current_logreg: "Hash logreg",
  embedding_logreg: "MiniLM logreg",
  embedding_mlp: "MiniLM MLP",
  pairwise_preference: "Pairwise pref",
  small_confidence: "Small logprobs",
};

/** Tab 3: Public QA router evaluation — Pareto cost/accuracy, vs-random forest, threshold sweeps, CV calibration, and cascade. */
export function RouterBenchmarksTab() {
  const benchmarks = useBenchmarks();
  const [params, setParams] = useSearchParams();

  useEffect(() => () => markAnalyticsTabSeen("router"), []);

  const routerFilter = params.get("router") ?? "all";
  const sourceFilter = params.get("source") ?? "all";
  const compareOpen = params.get("compare") === "1";

  const view = useMemo(
    () => selectRouterTabData(benchmarks.data, { router: routerFilter, source: sourceFilter }),
    [benchmarks.data, routerFilter, sourceFilter],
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

  const defaultKeyA = view.compareOptions[0]?.key ?? "always_small";
  const defaultKeyB =
    view.compareOptions.find((o) => o.key === "embedding_logreg")?.key ??
    view.compareOptions[1]?.key ??
    defaultKeyA;
  const keyA = params.get("compareA") ?? defaultKeyA;
  const keyB = params.get("compareB") ?? defaultKeyB;

  const optA = view.compareOptions.find((o) => o.key === keyA);
  const optB = view.compareOptions.find((o) => o.key === keyB);

  const compareRows = useMemo(() => {
    if (!optA || !optB) return [];
    const fmtDiff = (a: number, b: number, unit: string, dp = 1) => {
      const d = b - a;
      return `${d > 0 ? "+" : ""}${d.toFixed(dp)}${unit}`;
    };
    return [
      {
        metric: "Accuracy",
        valueA: `${optA.accuracyPct.toFixed(1)}%`,
        valueB: `${optB.accuracyPct.toFixed(1)}%`,
        delta: fmtDiff(optA.accuracyPct, optB.accuracyPct, " pp"),
      },
      {
        metric: "Cost / 1k",
        valueA: `$${optA.costPer1k.toFixed(3)}`,
        valueB: `$${optB.costPer1k.toFixed(3)}`,
        delta: fmtDiff(optA.costPer1k, optB.costPer1k, " $/1k", 3),
      },
      {
        metric: "Large share",
        valueA: `${optA.largeSharePct.toFixed(1)}%`,
        valueB: `${optB.largeSharePct.toFixed(1)}%`,
        delta: fmtDiff(optA.largeSharePct, optB.largeSharePct, " pp"),
      },
      {
        metric: "Brier score",
        valueA: optA.brierScore !== null ? optA.brierScore.toFixed(4) : "—",
        valueB: optB.brierScore !== null ? optB.brierScore.toFixed(4) : "—",
        delta:
          optA.brierScore !== null && optB.brierScore !== null
            ? fmtDiff(optA.brierScore, optB.brierScore, "", 4)
            : "—",
      },
      {
        metric: "vs Random (95% CI)",
        valueA:
          optA.beatsRandom === null
            ? "Baseline"
            : optA.beatsRandom
              ? "Beats random"
              : "Not distinguishable",
        valueB:
          optB.beatsRandom === null
            ? "Baseline"
            : optB.beatsRandom
              ? "Beats random"
              : "Not distinguishable",
        delta: "—",
      },
    ];
  }, [optA, optB]);

  const srcWarning = benchmarks.data?.sources.public_router.error;
  const srcError = benchmarks.error ?? (srcWarning ? new Error(srcWarning) : null);
  const isLoading = benchmarks.isLoading && !benchmarks.data;
  const anyBeats = Boolean(
    benchmarks.data?.sources.public_router.data?.any_router_beats_random_with_ci,
  );
  const beatingCount = view.forestItems.filter((i) => i.beatsRandom).length;
  const testedCount = view.forestItems.length;
  const topNonBase = view.compareOptions.find((o) => view.availableRouters.includes(o.key));

  return (
    <div className={styles.tabPanel}>
      <AnalyticsHeroCard
        badge={view.meta.badge}
        headline={view.meta.takeaway}
        label="Public QA router benchmark (GSM8K · MMLU · CSQA · ARC)"
        metric={
          testedCount > 0 ? `${String(beatingCount)}/${String(testedCount)}` : anyBeats ? "1+" : "0"
        }
        n={view.meta.n}
        sparkTone="neutral"
        tint="neutral"
        unit={
          topNonBase
            ? `routers beat random (95% CI) · top candidate ${topNonBase.label} (${topNonBase.accuracyPct.toFixed(1)}%)${view.modelsInfo ? ` · ${view.modelsInfo.small} vs ${view.modelsInfo.large}` : ""}`
            : undefined
        }
        updatedAt={view.meta.updatedAt}
      />

      <div className={styles.filterBar}>
        <FilterChipsRow
          label="Router"
          onChange={(v) => setParam("router", v)}
          options={[
            { value: "all", label: "All routers" },
            ...view.availableRouters.map((r) => ({ value: r, label: ROUTER_LABELS[r] ?? r })),
          ]}
          value={routerFilter}
        />
        <FilterChipsRow
          label="Source"
          onChange={(v) => setParam("source", v)}
          options={[
            { value: "all", label: "All sources" },
            ...view.availableSources.map((s) => ({ value: s, label: s })),
          ]}
          value={sourceFilter}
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
          options={view.compareOptions.map((o) => ({ key: o.key, label: o.label }))}
          rows={compareRows}
          title="Router strategy comparison"
        />
      )}

      <div className={styles.bentoGrid}>
        <div className={styles.span12}>
          <DeferredBelowFold frames={1}>
            <ChartCard
              badge={view.meta.badge}
              csv={{
                filename: "router-pareto.csv",
                headers: ["Strategy", "Cost $/1k", "Accuracy %", "Hollow Random?", "Note"],
                rows: view.paretoPoints.map((p) => [
                  p.label,
                  p.x.toFixed(4),
                  p.y.toFixed(2),
                  Boolean(p.hollow),
                  p.note ?? "",
                ]),
              }}
              empty={view.paretoPoints.length === 0}
              emptyDescription="No held-out router evaluation results in eval/public_router_results.json."
              error={srcError}
              footnote={view.meta.footnote}
              howToRead="Cost per 1k requests vs accuracy with 95% CIs. Hollow circles mark equal-large-share random baselines; the shaded upper-left quadrant represents outcomes strictly cheaper and more accurate than random."
              loading={isLoading}
              n={view.meta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="router"
              takeaway={
                view.paretoQuadrant
                  ? `Upper-left shaded quadrant marks outcomes strictly cheaper & more accurate than matched random ($${view.paretoQuadrant.x.toFixed(2)}/1k, ${view.paretoQuadrant.y.toFixed(1)}%).`
                  : null
              }
              title="Cost vs accuracy Pareto frontier (with random baselines)"
              updatedAt={view.meta.updatedAt}
            >
              <ScatterFrontier
                ariaLabel="Cost vs accuracy Pareto plot with hollow random baselines"
                frontier={view.paretoFrontier}
                points={view.paretoPoints}
                quadrant={
                  view.paretoQuadrant
                    ? {
                        x: view.paretoQuadrant.x,
                        y: view.paretoQuadrant.y,
                        bestCorner: "top-left",
                        bestLabel: view.paretoQuadrant.bestLabel,
                      }
                    : undefined
                }
                xFormat={(v) => `$${v.toFixed(2)}`}
                xLabel="Cost per 1k requests (USD)"
                yFormat={(v) => `${v.toFixed(1)}%`}
                yLabel="Held-out accuracy (%)"
              />
            </ChartCard>
          </DeferredBelowFold>
        </div>

        <div className={styles.span6}>
          <DeferredBelowFold frames={3}>
            <ChartCard
              badge={view.meta.badge}
              csv={{
                filename: "router-vs-random-forest.csv",
                headers: ["Router", "Mean diff pp", "CI Low pp", "CI High pp", "Status"],
                rows: view.forestItems.map((f) => [
                  f.label,
                  f.mean.toFixed(2),
                  f.ciLow.toFixed(2),
                  f.ciHigh.toFixed(2),
                  f.statusText,
                ]),
              }}
              empty={view.forestItems.length === 0}
              error={srcError}
              howToRead="95% bootstrap confidence interval of accuracy difference relative to a coin flip sending the exact same fraction of traffic to the large tier. Intervals spanning 0 are neutral."
              loading={isLoading}
              n={view.meta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="router"
              takeaway={
                view.forestItems.every((i) => !i.beatsRandom) && view.forestItems.length > 0
                  ? "Every tested router's 95% CI crosses 0.0 pp vs matched random."
                  : undefined
              }
              title="Accuracy difference vs matched random (95% CI)"
              updatedAt={view.meta.updatedAt}
            >
              <ForestPlot
                ariaLabel="Router accuracy delta vs matched random baseline"
                items={view.forestItems}
              />
            </ChartCard>
          </DeferredBelowFold>
        </div>

        <div className={styles.span6}>
          <DeferredBelowFold frames={5}>
            <ChartCard
              badge={view.meta.badge}
              csv={{
                filename: "router-cascade-comparison.csv",
                headers: ["Router", "Single acc %", "Cascade acc %", "Single $/1k", "Cascade $/1k"],
                rows: view.cascadeAccDumbbells.map((acc, idx) => [
                  acc.label,
                  acc.before.toFixed(2),
                  acc.after.toFixed(2),
                  view.cascadeCostDumbbells[idx]?.before.toFixed(3) ?? "",
                  view.cascadeCostDumbbells[idx]?.after.toFixed(3) ?? "",
                ]),
              }}
              empty={view.cascadeAccDumbbells.length === 0}
              error={srcError}
              howToRead="Compares single-shot routing against speculative escalation cascades tuned on validation data."
              loading={isLoading}
              n={view.meta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="router"
              takeaway={
                view.cascadeAccDumbbells.some((d) => !d.neutral)
                  ? "Cascade improves held-out accuracy for at least one model."
                  : "Cascade drops accuracy relative to single-shot (disabled by default in config)."
              }
              title="Single-shot vs cascade escalation"
              updatedAt={view.meta.updatedAt}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                <DumbbellChart
                  ariaLabel="Single-shot vs cascade accuracy"
                  items={view.cascadeAccDumbbells}
                  valueFormat={(v) => `${v.toFixed(1)}%`}
                  xLabel="Accuracy (%)"
                />
                {view.cascadeCostDumbbells.length > 0 && (
                  <DumbbellChart
                    ariaLabel="Single-shot vs cascade cost per 1k requests"
                    items={view.cascadeCostDumbbells}
                    valueFormat={(v) => `$${v.toFixed(2)}`}
                    xLabel="Cost per 1k ($)"
                  />
                )}
              </div>
            </ChartCard>
          </DeferredBelowFold>
        </div>

        <div className={styles.span6}>
          <DeferredBelowFold frames={7}>
            <ChartCard
              badge={view.meta.badge}
              csv={{
                filename: "router-threshold-accuracy.csv",
                headers: ["Router", "Threshold", "Accuracy %"],
                rows: view.sweepAccuracySeries.flatMap((s) =>
                  s.points.map((p) => [s.label, p.x, p.y.toFixed(2)]),
                ),
              }}
              empty={view.sweepAccuracySeries.length === 0}
              error={srcError}
              howToRead="Accuracy across probability thresholds τ with validation-chosen thresholds vertical and matched random dashed."
              loading={isLoading}
              n={view.meta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="router"
              title="Threshold sweep — accuracy (%)"
              updatedAt={view.meta.updatedAt}
            >
              <MultiSeriesChart
                ariaLabel="Router accuracy across probability thresholds"
                series={view.sweepAccuracySeries}
                thresholds={view.sweepThresholds}
                xFormat={(v) => v.toFixed(2)}
                xLabel="P(hard) threshold τ"
                yFormat={(v) => `${v.toFixed(1)}%`}
                yLabel="Accuracy (%)"
              />
            </ChartCard>
          </DeferredBelowFold>
        </div>

        <div className={styles.span6}>
          <DeferredBelowFold frames={9}>
            <ChartCard
              badge={view.meta.badge}
              csv={{
                filename: "router-threshold-cost.csv",
                headers: ["Router", "Threshold", "Cost $/1k"],
                rows: view.sweepCostSeries.flatMap((s) =>
                  s.points.map((p) => [s.label, p.x, p.y.toFixed(4)]),
                ),
              }}
              empty={view.sweepCostSeries.length === 0}
              error={srcError}
              howToRead="Cost per 1k requests across routing thresholds τ."
              loading={isLoading}
              n={view.meta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="router"
              title="Threshold sweep — cost ($/1k)"
              updatedAt={view.meta.updatedAt}
            >
              <MultiSeriesChart
                ariaLabel="Router cost per 1k requests across probability thresholds"
                series={view.sweepCostSeries}
                thresholds={view.sweepThresholds.filter((t) => t.x !== undefined)}
                xFormat={(v) => v.toFixed(2)}
                xLabel="P(hard) threshold τ"
                yFormat={(v) => `$${v.toFixed(2)}`}
                yLabel="Cost per 1k ($)"
              />
            </ChartCard>
          </DeferredBelowFold>
        </div>

        <div className={styles.span12}>
          <DeferredBelowFold frames={11}>
            <ChartCard
              badge={view.meta.badge}
              empty={view.perSourceSmallMultiples.length === 0}
              error={srcError}
              footnote={view.meta.footnote}
              howToRead="Held-out accuracy broken out by source benchmark (n=100 per source in default eval) on shared Y axes."
              loading={isLoading}
              n={view.meta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="router"
              title="Per-benchmark accuracy (shared Y scale)"
              updatedAt={view.meta.updatedAt}
            >
              <SmallMultiples
                ariaLabel="Accuracy across public QA sources"
                panels={view.perSourceSmallMultiples}
                yDomain={[0, 100]}
                yUnit="%"
              />
            </ChartCard>
          </DeferredBelowFold>
        </div>

        <div className={styles.span6}>
          <DeferredBelowFold frames={13}>
            <ChartCard
              badge={view.meta.badge}
              empty={view.calibrationBrierGroups.length === 0}
              error={srcError}
              howToRead="Out-of-fold 5-fold CV Brier score across none, Platt sigmoid, and isotonic calibration (lower is better calibrated)."
              loading={isLoading}
              n={benchmarks.data?.sources.public_router.data?.splits?.val ?? view.meta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="router"
              takeaway={view.overfitNotes[0] ?? null}
              title="Calibration CV — Brier score (lower better)"
              updatedAt={view.meta.updatedAt}
            >
              <WhiskerBarChart
                ariaLabel="Calibration cross-validation Brier scores"
                groups={view.calibrationBrierGroups}
                yUnit="Brier"
              />
            </ChartCard>
          </DeferredBelowFold>
        </div>

        <div className={styles.span6}>
          <DeferredBelowFold frames={15}>
            <ChartCard
              badge={view.meta.badge}
              empty={view.calibrationLogLossGroups.length === 0}
              error={srcError}
              howToRead="Out-of-fold CV log loss across calibrators. Isotonic calibrators whose in-fold vs out-of-fold gap diverges are rejected automatically."
              loading={isLoading}
              n={benchmarks.data?.sources.public_router.data?.splits?.val ?? view.meta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="router"
              takeaway={view.overfitNotes[1] ?? view.overfitNotes[0] ?? null}
              title="Calibration CV — log loss & overfit guard"
              updatedAt={view.meta.updatedAt}
            >
              <WhiskerBarChart
                ariaLabel="Calibration cross-validation log loss"
                groups={view.calibrationLogLossGroups}
                yUnit="Log loss"
              />
            </ChartCard>
          </DeferredBelowFold>
        </div>
      </div>
    </div>
  );
}
