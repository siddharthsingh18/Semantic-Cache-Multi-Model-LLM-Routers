import { useEffect, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { Badge } from "../../components/Badge";
import {
  ChartCard,
  DumbbellChart,
  MultiSeriesChart,
  WhiskerBarChart,
} from "../../components/analytics";
import { useBenchmarks } from "../../lib/routeQueries";
import styles from "./AnalyticsPage.module.css";
import { AnalyticsHeroCard, DeferredBelowFold, FilterChipsRow } from "./AnalyticsShared";
import { markAnalyticsTabSeen } from "./analyticsStore";
import { selectSystemTabData, type SystemTransportFilter } from "./systemSelectors";

const TRANSPORT_OPTIONS = [
  { value: "all", label: "HTTP + ASGI" },
  { value: "http", label: "HTTP loopback" },
  { value: "asgi", label: "Direct ASGI" },
];

/** Tab 4: Measured concurrency & HTTP batching separated cleanly from synthetic simulation benchmarks. */
export function SystemThroughputTab() {
  const benchmarks = useBenchmarks();
  const [params, setParams] = useSearchParams();

  useEffect(() => () => markAnalyticsTabSeen("system"), []);

  const rawT = params.get("transport");
  const transport: SystemTransportFilter = rawT === "http" || rawT === "asgi" ? rawT : "all";

  const view = useMemo(
    () => selectSystemTabData(benchmarks.data, transport),
    [benchmarks.data, transport],
  );

  const setTransport = (val: string) => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (val === "all") next.delete("transport");
        else next.set("transport", val);
        return next;
      },
      { replace: true },
    );
  };

  const hbWarning = benchmarks.data?.sources.http_batching.error;
  const simWarning = benchmarks.data?.sources.simulated_eval.error;
  const measuredError = benchmarks.error ?? (hbWarning ? new Error(hbWarning) : null);
  const simError = benchmarks.error ?? (simWarning ? new Error(simWarning) : null);
  const isLoading = benchmarks.isLoading && !benchmarks.data;

  const pool64Series = view.rpsSeries.find((s) => s.id.endsWith("-pool"));
  const heroRps = pool64Series?.points[pool64Series.points.length - 1]?.y ?? null;

  return (
    <div className={styles.tabPanel}>
      <AnalyticsHeroCard
        badge={view.measuredMeta.badge}
        headline={view.measuredMeta.takeaway}
        label="Measured system concurrency & CPU pool throughput"
        metric={heroRps !== null ? heroRps.toFixed(1) : "—"}
        n={view.measuredMeta.n}
        tint="teal"
        unit={heroRps !== null ? "req/s at c=64 (batched CPU pool)" : "no load measurement"}
        updatedAt={view.measuredMeta.updatedAt}
      />

      <div className={styles.filterBar}>
        <FilterChipsRow
          label="Transport"
          onChange={setTransport}
          options={TRANSPORT_OPTIONS}
          value={transport}
        />
        {view.measuredMeta.footnote && (
          <span className={styles.monoMeta}>{view.measuredMeta.footnote}</span>
        )}
      </div>

      <div className={styles.bentoGrid}>
        <div className={styles.span6}>
          <ChartCard
            badge={view.measuredMeta.badge}
            csv={{
              filename: "concurrency-rps.csv",
              headers: ["Runner", "Concurrency", "Throughput req/s"],
              rows: view.rpsSeries.flatMap((s) =>
                s.points.map((p) => [s.label, p.x, p.y.toFixed(2)]),
              ),
            }}
            empty={view.rpsSeries.length === 0}
            error={measuredError}
            footnote={view.measuredMeta.footnote}
            howToRead="Requests per second across concurrency c=1, 8, and 64 comparing synchronous event-loop embedding against bounded CPU-pool micro-batching."
            loading={isLoading}
            n={view.measuredMeta.n}
            onRetry={() => void benchmarks.refetch()}
            tabId="system"
            takeaway={view.efficiencySummary[0] ?? view.measuredMeta.takeaway}
            title="Concurrency scaling — throughput (req/s)"
            updatedAt={view.measuredMeta.updatedAt}
          >
            <MultiSeriesChart
              ariaLabel="Requests per second across concurrency 1, 8, 64"
              series={view.rpsSeries}
              xFormat={(v) => `c=${v.toFixed(0)}`}
              xLabel="Concurrency (log scale)"
              xScale="log"
              yFormat={(v) => `${v.toFixed(0)}`}
              yLabel="req/s"
            />
          </ChartCard>
        </div>

        <div className={styles.span6}>
          <ChartCard
            badge={view.measuredMeta.badge}
            csv={{
              filename: "concurrency-p95.csv",
              headers: ["Runner", "Concurrency", "p95 ms"],
              rows: view.p95Series.flatMap((s) =>
                s.points.map((p) => [s.label, p.x, p.y.toFixed(2)]),
              ),
            }}
            empty={view.p95Series.length === 0}
            error={measuredError}
            footnote={view.measuredMeta.footnote}
            howToRead="Tail p95 latency in milliseconds under increasing client concurrency (lower is faster)."
            loading={isLoading}
            n={view.measuredMeta.n}
            onRetry={() => void benchmarks.refetch()}
            tabId="system"
            takeaway={view.efficiencySummary[1] ?? view.efficiencySummary[0] ?? null}
            title="Concurrency scaling — tail latency (p95 ms)"
            updatedAt={view.measuredMeta.updatedAt}
          >
            <MultiSeriesChart
              ariaLabel="Tail p95 latency across concurrency 1, 8, 64"
              series={view.p95Series}
              xFormat={(v) => `c=${v.toFixed(0)}`}
              xLabel="Concurrency (log scale)"
              xScale="log"
              yFormat={(v) => `${v.toFixed(0)}`}
              yLabel="p95 ms"
            />
          </ChartCard>
        </div>

        <div className={styles.span6}>
          <ChartCard
            badge={view.measuredMeta.badge}
            empty={view.httpBatchingGroups.length === 0}
            error={measuredError}
            howToRead="Direct comparison between synchronous loop execution and CPU pool micro-batching at each concurrency tier."
            loading={isLoading}
            n={view.measuredMeta.n}
            onRetry={() => void benchmarks.refetch()}
            tabId="system"
            takeaway={view.measuredMeta.takeaway}
            title="Sync vs CPU pool batching (req/s)"
            updatedAt={view.measuredMeta.updatedAt}
          >
            <WhiskerBarChart
              ariaLabel="Sync vs CPU pool throughput grouped bar chart"
              groups={view.httpBatchingGroups}
              yUnit="req/s"
            />
          </ChartCard>
        </div>

        <div className={styles.span6}>
          <ChartCard
            badge={view.measuredMeta.badge}
            empty={view.loadLoopbackBars.length === 0}
            error={measuredError}
            footnote="Single-worker uvicorn loopback driving synthetic Zipf traffic over HTTP (load_c1, load_c8, load_c64)."
            howToRead="Observed loopback server throughput and p95 latency from load_c*.json."
            loading={isLoading}
            onRetry={() => void benchmarks.refetch()}
            tabId="system"
            title="HTTP 1-worker loopback suite"
            updatedAt={view.measuredMeta.updatedAt}
          >
            <WhiskerBarChart
              ariaLabel="HTTP loopback throughput and p95 at c=1, 8, 64"
              groups={view.loadLoopbackBars}
              yUnit="value"
            />
          </ChartCard>
        </div>
      </div>

      <DeferredBelowFold frames={1}>
        <div className={styles.bentoGrid}>
          <div className={styles.span6}>
            <ChartCard
              badge="Measured (live)"
              csv={{
                filename: "scale-workers.csv",
                headers: ["Config", "Concurrency", "Throughput req/s"],
                rows: view.scaleCompareGroups.flatMap((g) =>
                  g.items.map((it) => [g.group, it.label, it.value.toFixed(1)]),
                ),
              }}
              empty={view.scaleCompareGroups.length === 0}
              error={benchmarks.error}
              footnote={view.scaleFootnote ?? undefined}
              howToRead="Loopback /api/ask req/s at concurrency 8 and 64 across single-worker Uvicorn and 4-worker Gunicorn (uvloop + httptools) with PyTorch, ONNX, ONNX INT8, and Hashing."
              loading={isLoading}
              n={benchmarks.data?.sources.scale_benchmarks?.n ?? null}
              onRetry={() => void benchmarks.refetch()}
              tabId="system"
              takeaway={view.scaleTakeaway}
              title="Multi-worker ONNX vs single-worker HTTP"
              updatedAt={view.measuredMeta.updatedAt}
            >
              <WhiskerBarChart
                ariaLabel="Multi-worker ONNX vs single-worker HTTP req/s comparison"
                groups={view.scaleCompareGroups}
                yUnit="req/s"
              />
            </ChartCard>
          </div>

          <div className={styles.span6}>
            <ChartCard
              badge="Measured (live)"
              csv={{
                filename: "hnsw-ann-scaling.csv",
                headers: ["Series", "Entries", "p95 ms"],
                rows: view.annLatencySeries.flatMap((s) =>
                  s.points.map((p) => [s.label, p.x, p.y.toFixed(4)]),
                ),
              }}
              empty={view.annLatencySeries.length === 0}
              error={benchmarks.error}
              footnote="eval/cache_ann_results.json · 384-d clustered corpus · ef=8 and 1M ef=128 rejected below 99% recall@5."
              howToRead="Exact cosine scan vs HNSW ANN p95 lookup latency (ms) across 1k, 10k, 100k, and 1M entries using the fastest setting passing >= 99% recall@5."
              loading={isLoading}
              n={view.annMaxN}
              onRetry={() => void benchmarks.refetch()}
              tabId="system"
              takeaway={view.annRecallTakeaway}
              title="Exact scan vs HNSW ANN (1k to 1M)"
              updatedAt={view.measuredMeta.updatedAt}
            >
              <MultiSeriesChart
                ariaLabel="Exact cosine scan vs HNSW ANN p95 search latency from 1k to 1M entries"
                series={view.annLatencySeries}
                xFormat={(v) =>
                  v >= 1_000_000 ? "1M" : v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v)
                }
                xLabel="Cached entries (log scale)"
                xScale="log"
                yFormat={(v) => `${v.toFixed(2)} ms`}
                yLabel="p95 ms"
              />
            </ChartCard>
          </div>

          <div className={styles.span12}>
            <ChartCard
              badge="Measured (public data)"
              csv={{
                filename: "onnx-int8-latency.csv",
                headers: ["Backend", "Mode", "Latency ms"],
                rows: view.onnxLatencyGroups.flatMap((g) =>
                  g.items.map((it) => [g.group, it.label, it.value.toFixed(3)]),
                ),
              }}
              empty={view.onnxLatencyGroups.length === 0}
              error={benchmarks.error}
              footnote="eval/onnx_quant_results.json · all-MiniLM-L6-v2 on 207 held-out cache pairs (single mean ms and batch-64 ms/q)."
              howToRead="Single-query mean and 64-query batch per-item latency (ms) across PyTorch CPU, ONNX FP32, and dynamic INT8 ONNX against the <= 1 pp held-out F1 gate."
              loading={isLoading}
              n={view.onnxN}
              onRetry={() => void benchmarks.refetch()}
              tabId="system"
              takeaway={view.onnxTakeaway}
              title="ONNX FP32 vs INT8 latency & held-out F1"
              updatedAt={view.measuredMeta.updatedAt}
            >
              <WhiskerBarChart
                ariaLabel="PyTorch CPU vs ONNX FP32 vs ONNX INT8 latency comparison"
                groups={view.onnxLatencyGroups}
                yUnit="ms"
              />
            </ChartCard>
          </div>
        </div>
      </DeferredBelowFold>

      <DeferredBelowFold frames={3}>
        <section aria-labelledby="sim-section-heading" className={styles.tabPanel}>
          <div className={styles.sectionDivider}>
            <div>
              <h2 className={styles.sectionHeading} id="sim-section-heading">
                Simulated Evaluation Suite
              </h2>
              <p className={styles.pageSubtitle}>
                Synthetic 3,000-request Zipf SaaS replay and synthetic router training runs — never
                mixed with live or public-data measurements.
              </p>
            </div>
            <Badge tone="warning">Simulated</Badge>
          </div>

          <div className={styles.bentoGrid}>
            <div className={styles.span6}>
              <ChartCard
                badge="Simulated"
                csv={{
                  filename: "sim-warmup.csv",
                  headers: ["Requests n", "Hit rate %"],
                  rows: view.warmupSeries.flatMap((s) =>
                    s.points.map((p) => [p.x, p.y.toFixed(2)]),
                  ),
                }}
                empty={view.warmupSeries.length === 0}
                error={simError}
                footnote={view.simMeta.footnote}
                howToRead="Cumulative semantic cache hit rate across simulated request counts on a log X axis, annotated at 100, 1k, and 3k requests."
                loading={isLoading}
                n={view.simMeta.n}
                onRetry={() => void benchmarks.refetch()}
                tabId="system"
                takeaway={view.simMeta.takeaway}
                title="Cache warm-up curve (simulated)"
                updatedAt={view.simMeta.updatedAt}
              >
                <MultiSeriesChart
                  ariaLabel="Simulated cache warmup hit rate curve"
                  series={view.warmupSeries}
                  thresholds={view.warmupMarkers}
                  xFormat={(v) => `${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v)}`}
                  xLabel="Requests processed (log scale)"
                  xScale="log"
                  yFormat={(v) => `${v.toFixed(0)}%`}
                  yLabel="Hit rate (%)"
                />
              </ChartCard>
            </div>

            <div className={styles.span6}>
              <ChartCard
                badge="Simulated"
                empty={view.cacheSweepHitSeries.length === 0}
                error={simError}
                footnote={view.simMeta.footnote}
                howToRead="Linked simulated threshold sweep showing hit rate (left) vs wrong cache hits (right) with slot guard enabled vs disabled."
                loading={isLoading}
                n={view.simMeta.n}
                onRetry={() => void benchmarks.refetch()}
                tabId="system"
                title="Simulated threshold sweep (hit % vs wrong hits)"
                updatedAt={view.simMeta.updatedAt}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                  <MultiSeriesChart
                    ariaLabel="Simulated threshold sweep hit rate"
                    height={210}
                    series={view.cacheSweepHitSeries}
                    xFormat={(v) => v.toFixed(2)}
                    xLabel="Similarity threshold"
                    yFormat={(v) => `${v.toFixed(0)}%`}
                    yLabel="Hit rate %"
                  />
                  <MultiSeriesChart
                    ariaLabel="Simulated threshold sweep wrong hits"
                    height={210}
                    series={view.cacheSweepWrongSeries}
                    xFormat={(v) => v.toFixed(2)}
                    xLabel="Similarity threshold"
                    yFormat={(v) => `${v.toFixed(0)}`}
                    yLabel="Wrong hits"
                  />
                </div>
              </ChartCard>
            </div>
          </div>
        </section>
      </DeferredBelowFold>

      <DeferredBelowFold frames={5}>
        <div className={styles.bentoGrid}>
          <div className={styles.span6}>
            <ChartCard
              badge="Simulated"
              empty={view.strategyCostGroups.length === 0}
              error={simError}
              footnote={view.simMeta.footnote}
              howToRead="10-seed mean and [min, max] range bands of simulated cost per 1k requests across all 6 strategies."
              loading={isLoading}
              n={view.simMeta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="system"
              title="6 Strategies — Cost $/1k (10-seed range)"
              updatedAt={view.simMeta.updatedAt}
            >
              <WhiskerBarChart
                ariaLabel="6-strategy simulated cost with 10-seed min-max whiskers"
                groups={view.strategyCostGroups}
                yUnit="$/1k"
              />
            </ChartCard>
          </div>

          <div className={styles.span6}>
            <ChartCard
              badge="Simulated"
              empty={view.strategyAccGroups.length === 0}
              error={simError}
              footnote={view.simMeta.footnote}
              howToRead="10-seed mean and [min, max] range bands of simulated answer accuracy across the 6 routing/caching strategies."
              loading={isLoading}
              n={view.simMeta.n}
              onRetry={() => void benchmarks.refetch()}
              tabId="system"
              title="6 Strategies — Accuracy % (10-seed range)"
              updatedAt={view.simMeta.updatedAt}
            >
              <WhiskerBarChart
                ariaLabel="6-strategy simulated accuracy with 10-seed min-max whiskers"
                groups={view.strategyAccGroups}
                yDomain={[0, 100]}
                yUnit="%"
              />
            </ChartCard>
          </div>

          <div className={styles.span12}>
            <ChartCard
              badge="Simulated"
              empty={view.trainingValAccSeries.length === 0}
              error={simError}
              footnote={
                view.trainingChosen
                  ? `models/training.json · chosen model: ${view.trainingChosen}`
                  : "models/training.json"
              }
              howToRead="Epoch-by-epoch validation accuracy, training cross-entropy loss, and held-out val-vs-test split check on synthetic SaaS difficulty prompts."
              loading={isLoading}
              n={benchmarks.data?.sources.router_training.n ?? null}
              onRetry={() => void benchmarks.refetch()}
              tabId="system"
              title="Router training history (synthetic SaaS prompts)"
              updatedAt={view.simMeta.updatedAt}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(17rem, 1fr))",
                  gap: "var(--space-4)",
                }}
              >
                <MultiSeriesChart
                  ariaLabel="Router validation accuracy over training epochs"
                  height={240}
                  series={view.trainingValAccSeries}
                  xFormat={(v) => `ep ${v.toFixed(0)}`}
                  xLabel="Epoch"
                  yFormat={(v) => `${v.toFixed(0)}%`}
                  yLabel="Val accuracy %"
                />
                <MultiSeriesChart
                  ariaLabel="Router training loss over epochs"
                  height={240}
                  series={view.trainingLossSeries}
                  xFormat={(v) => `ep ${v.toFixed(0)}`}
                  xLabel="Epoch"
                  yFormat={(v) => v.toFixed(2)}
                  yLabel="Loss"
                />
              </div>
              {view.trainingValTestDumbbells.length > 0 && (
                <DumbbellChart
                  ariaLabel="Validation vs held-out synthetic test accuracy"
                  items={view.trainingValTestDumbbells}
                  valueFormat={(v) => `${v.toFixed(1)}%`}
                  xLabel="Accuracy (%)"
                />
              )}
            </ChartCard>
          </div>
        </div>
      </DeferredBelowFold>
    </div>
  );
}
