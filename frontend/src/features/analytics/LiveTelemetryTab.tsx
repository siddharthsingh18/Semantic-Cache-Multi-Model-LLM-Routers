import { useEffect, useMemo } from "react";
import { Badge } from "../../components/Badge";
import { CacheHeatStrip } from "../../components/CacheHeatStrip";
import { RequestFlowDiagram } from "../../components/RequestFlowDiagram";
import { ChartCard, MultiSeriesChart, StackedDistribution } from "../../components/analytics";
import { useGatewayConfig, useStats } from "../../lib/queries";
import { useLog } from "../../lib/routeQueries";
import { isPopulatedStats } from "../../lib/types";
import styles from "./AnalyticsPage.module.css";
import { AnalyticsHeroCard } from "./AnalyticsShared";
import { markAnalyticsTabSeen } from "./analyticsStore";
import { selectLiveTabData } from "./liveSelectors";

function ShadowAccuracyGauge({
  estimate,
  ci95,
  sampleSize,
  dailySpendUsd,
  judgeLabel,
  humanAccuracy,
  humanSampleSize,
  agreementRate,
  agreementMatched,
  collecting,
}: {
  estimate: number | null;
  ci95: [number, number] | null;
  sampleSize: number;
  dailySpendUsd: number | null;
  judgeLabel: string;
  humanAccuracy: number | null;
  humanSampleSize: number;
  agreementRate: number | null;
  agreementMatched: number;
  collecting: boolean;
}) {
  const pct = estimate !== null ? Math.max(0, Math.min(100, estimate * 100)) : 0;
  const radius = 58;
  const arcLen = Math.PI * radius;
  const dashOffset = arcLen * (1 - pct / 100);
  const ciLo = ci95 ? Math.max(0, ci95[0] * 100) : null;
  const ciHi = ci95 ? Math.min(100, ci95[1] * 100) : null;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "var(--space-2)",
        padding: "var(--space-2) 0",
      }}
    >
      <svg
        aria-label="Shadow accuracy estimate gauge"
        height="106"
        viewBox="0 0 160 100"
        width="180"
      >
        <path
          d="M 22 80 A 58 58 0 0 1 138 80"
          fill="none"
          stroke="var(--color-border-strong)"
          strokeLinecap="round"
          strokeWidth="12"
        />
        {ciLo !== null && ciHi !== null && (
          <path
            d="M 22 80 A 58 58 0 0 1 138 80"
            fill="none"
            stroke="var(--color-tier-small)"
            strokeDasharray={`${(((ciHi - ciLo) / 100) * arcLen).toFixed(1)} ${arcLen.toFixed(1)}`}
            strokeDashoffset={(-((ciLo / 100) * arcLen)).toFixed(1)}
            strokeLinecap="round"
            strokeOpacity="0.4"
            strokeWidth="16"
          />
        )}
        {estimate !== null && (
          <path
            d="M 22 80 A 58 58 0 0 1 138 80"
            fill="none"
            stroke="var(--color-tier-cache)"
            strokeDasharray={`${arcLen.toFixed(1)} ${arcLen.toFixed(1)}`}
            strokeDashoffset={dashOffset.toFixed(1)}
            strokeLinecap="round"
            strokeWidth="12"
          />
        )}
        <text
          fill="var(--color-text-primary)"
          fontFamily="var(--font-serif)"
          fontSize="22"
          textAnchor="middle"
          x="80"
          y="72"
        >
          {estimate !== null ? `${pct.toFixed(1)}%` : "—"}
        </text>
        <text
          fill="var(--color-text-subtle)"
          fontFamily="var(--font-mono)"
          fontSize="10"
          textAnchor="middle"
          x="80"
          y="90"
        >
          estimate · n={sampleSize}
        </text>
      </svg>

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "var(--space-2)",
          justifyContent: "center",
        }}
      >
        <Badge tone="small">{judgeLabel}</Badge>
        <Badge tone={collecting ? "warning" : "cache"}>
          {collecting ? "Collecting samples" : "Estimate · 95% Wilson CI"}
        </Badge>
        {ciLo !== null && ciHi !== null && (
          <span className={styles.monoMeta}>
            CI [{ciLo.toFixed(1)}%, {ciHi.toFixed(1)}%]
          </span>
        )}
        <Badge tone={humanSampleSize > 0 ? "cache" : "neutral"}>
          Human-labelled:{" "}
          {humanAccuracy !== null
            ? `${(humanAccuracy * 100).toFixed(1)}% (n=${String(humanSampleSize)})`
            : "n=0"}
        </Badge>
        {agreementMatched > 0 && agreementRate !== null && (
          <span className={styles.monoMeta}>
            Agreement {(agreementRate * 100).toFixed(1)}% (n={String(agreementMatched)})
          </span>
        )}
        {dailySpendUsd !== null && (
          <span className={styles.monoMeta}>shadow ${dailySpendUsd.toFixed(4)}/day</span>
        )}
      </div>
    </div>
  );
}

/** Tab 1: Live gateway telemetry powered by /api/stats, /api/log?limit=200, and /api/config. */
export function LiveTelemetryTab() {
  const stats = useStats();
  const logs = useLog(200);
  const config = useGatewayConfig();

  useEffect(() => () => markAnalyticsTabSeen("live"), []);

  const pop = isPopulatedStats(stats.data) ? stats.data : null;
  const logRows = useMemo(() => logs.data ?? [], [logs.data]);
  const view = useMemo(
    () => selectLiveTabData(stats.data, logRows, config.data),
    [stats.data, logRows, config.data],
  );

  const reqRate = useMemo(() => {
    if (logRows.length < 2) return pop && pop.n > 0 ? 0.5 : 0;
    const times = logRows.map((r) => r.ts).filter((t) => Number.isFinite(t));
    if (times.length < 2) return 0.5;
    const spanSec = Math.max(1, (Math.max(...times) - Math.min(...times)) / 1000);
    return Number((times.length / spanSec).toFixed(2));
  }, [logRows, pop]);

  const loadingLive = stats.isLoading && !stats.data;
  const loadingLogs = logs.isLoading && !logs.data;

  return (
    <div className={styles.tabPanel}>
      <AnalyticsHeroCard
        badge={view.meta.badge}
        extraBadge={
          view.hero.requests > 0 ? (
            <Badge tone="neutral">{view.hero.hitRatePct.toFixed(1)}% hit rate</Badge>
          ) : undefined
        }
        headline={view.hero.headline}
        label="Live gateway savings"
        metric={`$${view.hero.savedUsd.toFixed(4)}`}
        n={view.meta.n}
        sparkTone="teal"
        sparkValues={view.hero.sparkValues}
        tint="teal"
        unit={
          view.hero.requests > 0
            ? `saved (${view.hero.savingsPct.toFixed(1)}% vs always large)`
            : "waiting for traffic"
        }
      />

      <div className={styles.bentoGrid}>
        <div className={styles.span8}>
          <RequestFlowDiagram
            blocked={pop?.blocked ?? 0}
            errors={pop?.cache_errors ?? 0}
            loading={loadingLive}
            requestRate={reqRate}
            split={pop?.split ?? {}}
            tiers={config.data?.tiers}
          />
        </div>
        <div className={styles.span4}>
          <CacheHeatStrip fallbackHitRate={pop?.hit_rate ?? 0} hitSeries={pop?.hit_series} />
        </div>

        <div className={styles.span6}>
          <ChartCard
            badge={view.meta.badge}
            csv={{
              filename: "similarity-distribution.csv",
              headers: ["Bin", "Hit", "Blocked", "Miss"],
              rows: view.similarityBins.map((b) => [
                b.label,
                b.segments[0]?.value ?? 0,
                b.segments[1]?.value ?? 0,
                b.segments[2]?.value ?? 0,
              ]),
            }}
            empty={view.similarityBins.length === 0}
            emptyDescription="Send or replay requests to inspect cache similarity score distribution."
            error={logs.error}
            howToRead="Latest 200 log rows bucketed by cosine similarity and stacked by final cache decision. The vertical line marks cache_threshold."
            loading={loadingLogs}
            n={logRows.length}
            onRetry={() => void logs.refetch()}
            tabId="live"
            takeaway={
              typeof config.data?.cache_threshold === "number"
                ? `Configured similarity threshold: ${config.data.cache_threshold.toFixed(2)} across last ${String(logRows.length)} rows.`
                : null
            }
            title="Similarity score distribution"
          >
            <StackedDistribution
              ariaLabel="Cache similarity distribution"
              bins={view.similarityBins}
              threshold={
                view.similarityThresholdLabel
                  ? {
                      binLabel: view.similarityThresholdLabel,
                      label: `τ=${(config.data?.cache_threshold ?? 0.8).toFixed(2)}`,
                      tone: "amber",
                    }
                  : undefined
              }
              xLabel="Cosine similarity"
              yLabel="Requests"
            />
          </ChartCard>
        </div>

        <div className={styles.span6}>
          <ChartCard
            badge={view.meta.badge}
            csv={{
              filename: "router-confidence.csv",
              headers: ["P(hard) bin", "Cache", "Small", "Large"],
              rows: view.pHardBins.map((b) => [
                b.label,
                b.segments[0]?.value ?? 0,
                b.segments[1]?.value ?? 0,
                b.segments[2]?.value ?? 0,
              ]),
            }}
            empty={view.pHardBins.length === 0}
            emptyDescription="Router difficulty probabilities appear once requests run through the gateway."
            error={logs.error}
            howToRead="Predicted difficulty probability P(hard) across recent requests, colored by resolved execution tier."
            loading={loadingLogs}
            n={logRows.length}
            onRetry={() => void logs.refetch()}
            tabId="live"
            takeaway={
              view.tierShares.total > 0
                ? `Tier share across last ${String(view.tierShares.total)} rows: Cache ${view.tierShares.cachePct.toFixed(1)}%, Small ${view.tierShares.smallPct.toFixed(1)}%, Large ${view.tierShares.largePct.toFixed(1)}%.`
                : null
            }
            title="Router confidence & tier split"
          >
            <StackedDistribution
              ariaLabel="Router difficulty probability distribution"
              bins={view.pHardBins}
              threshold={
                view.routerThresholdLabel
                  ? {
                      binLabel: view.routerThresholdLabel,
                      label: `P=${(config.data?.router_threshold ?? 0.5).toFixed(2)}`,
                      tone: "violet",
                    }
                  : undefined
              }
              xLabel="P(hard)"
              yLabel="Requests"
            />
          </ChartCard>
        </div>

        <div className={styles.span6}>
          <ChartCard
            badge={view.meta.badge}
            csv={{
              filename: "latency-ecdf.csv",
              headers: ["Path", "Latency (ms)", "Cumulative %"],
              rows: view.latencyEcdfSeries.flatMap((s) => s.points.map((p) => [s.label, p.x, p.y])),
            }}
            empty={view.latencyEcdfSeries.length === 0}
            emptyDescription="Run requests or replay traffic to build cache vs model latency CDF curves."
            error={logs.error}
            howToRead="Empirical cumulative distribution function (ECDF) showing the percentage of requests finishing within a given latency in milliseconds."
            loading={loadingLogs}
            n={logRows.length}
            onRetry={() => void logs.refetch()}
            tabId="live"
            takeaway={
              view.latencyMarkers
                ? `Overall median latency p50 is ${view.latencyMarkers.p50.toFixed(1)} ms; tail p95 is ${view.latencyMarkers.p95.toFixed(1)} ms.`
                : null
            }
            title="Latency ECDF (cache vs model)"
          >
            <MultiSeriesChart
              ariaLabel="Cumulative latency distribution split cache vs model"
              series={view.latencyEcdfSeries}
              thresholds={
                view.latencyMarkers
                  ? [
                      {
                        x: view.latencyMarkers.p50,
                        label: `p50 ${view.latencyMarkers.p50.toFixed(0)}ms`,
                        tone: "teal",
                      },
                      {
                        x: view.latencyMarkers.p95,
                        label: `p95 ${view.latencyMarkers.p95.toFixed(0)}ms`,
                        tone: "amber",
                      },
                    ]
                  : []
              }
              xFormat={(v) => `${v.toFixed(0)} ms`}
              xLabel="Latency (ms)"
              yFormat={(v) => `${v.toFixed(0)}%`}
              yLabel="% of requests <="
            />
          </ChartCard>
        </div>

        <div className={styles.span6}>
          <ChartCard
            badge={view.shadow.estimate !== null ? "Experimental" : view.meta.badge}
            empty={false}
            error={stats.error}
            footnote={
              view.shadow.label
                ? `${view.shadow.label} — individual unlabelled requests keep correct=null.`
                : "Shadow judge samples 2% of traffic when enabled without delaying answers."
            }
            howToRead="Background shadow evaluation compares routed answers against the opposite tier on non-PII traffic; reported as an estimate with 95% Wilson CI."
            loading={loadingLive}
            n={view.shadow.sampleSize}
            onRetry={() => void stats.refetch()}
            tabId="live"
            takeaway={
              view.shadow.collecting
                ? `Collecting shadow evaluation samples (${String(view.shadow.sampleSize)} recorded so far).`
                : `Estimated live accuracy ${((view.shadow.estimate ?? 0) * 100).toFixed(1)}% over n=${String(view.shadow.sampleSize)} shadow comparisons.`
            }
            title="Shadow accuracy (estimate)"
          >
            <ShadowAccuracyGauge
              agreementMatched={view.shadow.agreementMatched}
              agreementRate={view.shadow.agreementRate}
              ci95={view.shadow.ci95}
              collecting={view.shadow.collecting}
              dailySpendUsd={view.shadow.dailySpendUsd}
              estimate={view.shadow.estimate}
              humanAccuracy={view.shadow.humanAccuracy}
              humanSampleSize={view.shadow.humanSampleSize}
              judgeLabel={view.shadow.judgeLabel}
              sampleSize={view.shadow.sampleSize}
            />
          </ChartCard>
        </div>

        <div className={styles.span12}>
          <ChartCard
            badge={view.meta.badge}
            csv={{
              filename: "cumulative-spend.csv",
              headers: ["Series", "Request #", "USD"],
              rows: view.cumCostSeries.flatMap((s) => s.points.map((p) => [s.label, p.x, p.y])),
            }}
            empty={view.cumCostSeries.length === 0}
            emptyDescription="No cumulative spend series recorded yet."
            error={stats.error}
            footnote={
              config.data?.mode === "live" && pop?.baseline_cost_estimated
                ? "Always-large baseline cost is estimated from token pricing tables."
                : undefined
            }
            howToRead="Shaded teal band shows cumulative dollar savings between always-large baseline spend and actual routed + cached spend."
            loading={loadingLive}
            n={pop?.n ?? null}
            onRetry={() => void stats.refetch()}
            tabId="live"
            takeaway={view.hero.headline}
            title="Cumulative spend vs baseline"
          >
            <MultiSeriesChart
              ariaLabel="Cumulative spend versus baseline with shaded savings band"
              series={view.cumCostSeries}
              xFormat={(v) => `#${v.toFixed(0)}`}
              xLabel="Request sequence"
              yFormat={(v) => `$${v.toFixed(3)}`}
              yLabel="Cumulative USD"
            />
          </ChartCard>
        </div>
      </div>
    </div>
  );
}
