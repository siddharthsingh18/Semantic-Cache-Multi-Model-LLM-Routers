import { lazy, Suspense, useEffect } from "react";
import { Link } from "react-router-dom";
import { Badge } from "../../components/Badge";
import { Chip } from "../../components/Chip";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { GlassCard } from "../../components/GlassCard";
import { OdometerCounter } from "../../components/OdometerCounter";
import { PrismIcon } from "../../components/PrismIcon";
import { Skeleton } from "../../components/Skeleton";
import { Sparkline } from "../../components/Sparkline";
import { Tooltip } from "../../components/Tooltip";
import { formatDurationMs, formatPercent, formatUsd } from "../../lib/format";
import { setPrismLightCast } from "../../lib/lightModel";
import { useOrbSignals } from "../../lib/useOrbSignals";
import type { StartupPhase } from "../../lib/startupSequence";
import type { GatewayTierConfig, StatsPopulatedResponse } from "../../lib/types";
import { useMorphNumbers } from "../../lib/useMorphValues";
import type { KpiDetailKey } from "./KpiDetailModal";
import layoutStyles from "./OverviewPage.module.css";
import populatedStyles from "./OverviewPopulatedView.module.css";

const styles = { ...layoutStyles, ...populatedStyles };
import { computeOverviewTrends, type DeltaDirection, type DeltaJudgment } from "./overviewTrends";

const GatewayOrb = lazy(() =>
  import("../../components/GatewayOrb").then((m) => ({ default: m.GatewayOrb })),
);
const HeroRefractionLayer = lazy(() =>
  import("./HeroRefractionLayer").then((m) => ({ default: m.HeroRefractionLayer })),
);
const CostChart = lazy(() =>
  import("../../components/CostChart").then((m) => ({ default: m.CostChart })),
);
const TierDonut = lazy(() =>
  import("../../components/TierDonut").then((m) => ({ default: m.TierDonut })),
);
const LatencyHistogram = lazy(() =>
  import("../../components/LatencyHistogram").then((m) => ({ default: m.LatencyHistogram })),
);

function KpiDelta({
  direction,
  judgment,
  text,
}: {
  direction: DeltaDirection;
  judgment: DeltaJudgment;
  text: string;
}) {
  const iconName =
    direction === "up" ? "chevronUp" : direction === "down" ? "chevronDown" : "router";
  const statusWord = judgment === "favorable" ? "good" : judgment === "watch" ? "watch" : "steady";
  return (
    <span className={`${styles.kpiSub} ${styles[`judge_${judgment}`]}`}>
      <PrismIcon className={styles.kpiDeltaIcon} name={iconName} size={13} />
      <span>{text}</span>
      {judgment !== "neutral" && <span className={styles.kpiJudgeTag}>({statusWord})</span>}
    </span>
  );
}

export interface OverviewPopulatedViewProps {
  populated: StatsPopulatedResponse;
  tiers?: ReadonlyArray<GatewayTierConfig>;
  activeKpi: KpiDetailKey | null;
  sharedKpi: KpiDetailKey | null;
  openKpi: (key: KpiDetailKey, el: HTMLElement) => void;
  replayPending: boolean;
  resetPending: boolean;
  onReplay: () => void;
  onReset: () => void;
  onToggleGuard: () => void;
  onRefetchStats: () => void;
  guardEnabled: boolean;
  startupPhase: StartupPhase;
  reducedMotion: boolean;
}

export function OverviewPopulatedView({
  populated,
  tiers,
  activeKpi,
  sharedKpi,
  openKpi,
  replayPending,
  resetPending,
  onReplay,
  onReset,
  onToggleGuard,
  onRefetchStats,
  guardEnabled,
  startupPhase,
  reducedMotion,
}: OverviewPopulatedViewProps) {
  const rawSavedTarget = Math.max(0, populated.baseline - populated.cost);
  const savedTarget = !reducedMotion && startupPhase === "logo" ? 0 : rawSavedTarget;
  const [displayedSaved] = useMorphNumbers("overview-hero-saved", [savedTarget], reducedMotion);
  const orbSignals = useOrbSignals({ statsOverride: populated });

  const prismTotal = Math.max(1, populated.n);
  const prismCacheShare = (populated.split.cache ?? 0) / prismTotal;
  const prismSmallShare = (populated.split.small ?? 0) / prismTotal;
  const prismLargeShare = (populated.split.large ?? 0) / prismTotal;
  const prismBlockedShare = (populated.blocked ?? 0) / prismTotal;

  useEffect(() => {
    setPrismLightCast({
      cache: prismCacheShare,
      small: prismSmallShare,
      large: prismLargeShare,
      blocked: prismBlockedShare,
    });
    return () => {
      setPrismLightCast(null);
    };
  }, [prismCacheShare, prismSmallShare, prismLargeShare, prismBlockedShare]);

  const trends = computeOverviewTrends(populated);
  const blockSeries = trends.requestSeries.map((_reqPoint, idx, arr) =>
    idx === arr.length - 1 ? populated.blocked : (populated.blocked * (idx + 1)) / arr.length,
  );
  const splitSummary = Object.entries(populated.split)
    .filter(([tier]) => tier !== "cache")
    .map(([tier, count]) => `${tier} ${String(count)}`)
    .join(" · ");

  return (
    <>
      <GlassCard blur className={styles.heroCard} tint="violet">
        <Suspense fallback={null}>
          <HeroRefractionLayer />
        </Suspense>
        <div className={styles.heroPrismGrid}>
          <div className={styles.heroPrimary}>
            <div className={styles.heroTop}>
              <span className={styles.heroEyebrowWrap}>
                <span className={styles.heroEyebrow}>Money saved vs always-large</span>
                <Tooltip content="Baseline always-large model spend minus actual cache and routed tier spend.">
                  <button
                    aria-label="How money saved is calculated"
                    className={styles.heroInfoBtn}
                    type="button"
                  >
                    <PrismIcon name="info" size={14} />
                  </button>
                </Tooltip>
              </span>
              <div className={styles.heroBadges}>
                <Badge tone="cache">{formatPercent(populated.savings)} cheaper</Badge>
                <Badge tone="neutral">{trends.savingsDeltaLabel}</Badge>
              </div>
            </div>

            <div className={styles.heroValueRow}>
              <div className={styles.heroFigure}>
                <span className={styles.heroAmount} data-testid="hero-saved">
                  <OdometerCounter value={formatUsd(displayedSaved ?? rawSavedTarget)} />
                </span>
                <span className={styles.heroUnit}>saved</span>
              </div>
              <div className={styles.heroSpark}>
                <Sparkline height={32} tone="teal" values={trends.savingsSeries} width={132} />
              </div>
            </div>

            <div className={styles.heroFooter}>
              <div className={styles.heroMetaRow}>
                <span className={styles.heroDetail}>
                  {formatUsd(populated.cost)} spent · {formatUsd(populated.baseline)} baseline
                  {populated.baseline_cost_estimated ? " (est.)" : ""}
                </span>
                <button
                  className={styles.accuracyPill}
                  data-testid="kpi-card-accuracy"
                  onClick={(event) => {
                    openKpi("accuracy", event.currentTarget);
                  }}
                  style={
                    !reducedMotion && sharedKpi === "accuracy" && activeKpi === null
                      ? { viewTransitionName: "detail-expand-card" }
                      : undefined
                  }
                  type="button"
                >
                  <span className={styles.accuracyLabel}>Accuracy</span>
                  <span className={styles.accuracyValue} data-testid="kpi-accuracy">
                    {populated.accuracy === null
                      ? "not measured"
                      : formatPercent(populated.accuracy)}
                  </span>
                </button>
                {populated.accuracy === null && populated.accuracy_estimate && (
                  <Link className={styles.heroDetail} to="/review">
                    {populated.accuracy_estimate.judge_label ?? "Judge estimate"}:{" "}
                    {populated.accuracy_estimate.estimate !== null
                      ? formatPercent(populated.accuracy_estimate.estimate)
                      : "collecting"}
                    {" · "}Human-labelled:{" "}
                    {populated.accuracy_estimate.human_labelled?.accuracy !== null &&
                    populated.accuracy_estimate.human_labelled?.accuracy !== undefined
                      ? `${formatPercent(populated.accuracy_estimate.human_labelled.accuracy)} (n=${String(populated.accuracy_estimate.human_labelled.sample_size)})`
                      : "n=0"}
                  </Link>
                )}
              </div>

              <div className={styles.actionChips}>
                <Link className={styles.ctaLink} to="/ask">
                  Ask a prompt
                </Link>
                <Chip disabled={replayPending || resetPending} onClick={onReplay}>
                  {replayPending ? "Replaying…" : "Replay 300"}
                </Chip>
                <Chip disabled={replayPending || resetPending} onClick={onReset}>
                  Reset
                </Chip>
                <Chip
                  disabled={replayPending || resetPending}
                  onClick={onToggleGuard}
                  selected={guardEnabled}
                >
                  {guardEnabled ? "Guard on" : "Guard off"}
                </Chip>
              </div>
            </div>
          </div>

          <div className={styles.heroPrismSlot}>
            <Suspense fallback={<Skeleton height="13.75rem" variant="circle" width="13.75rem" />}>
              <GatewayOrb
                events={orbSignals.events}
                hitRate={orbSignals.hitRate}
                latestLabel={orbSignals.latestLabel}
                requestRate={orbSignals.requestRate}
                shimmerLoad={orbSignals.shimmerLoad}
                size={220}
              />
            </Suspense>
          </div>
        </div>
      </GlassCard>

      <section aria-label="Gateway KPIs" className={styles.kpiGrid}>
        <div className={styles.kpiCardWrap}>
          <GlassCard
            as="button"
            className={styles.kpiTile}
            data-testid="kpi-card-requests"
            onClick={(event) => {
              openKpi("requests", event.currentTarget);
            }}
            pressable
            style={
              !reducedMotion && sharedKpi === "requests" && activeKpi === null
                ? { viewTransitionName: "detail-expand-card" }
                : undefined
            }
            tint="neutral"
          >
            <div className={styles.kpiTop}>
              <span
                className={styles.kpiLabel}
                style={
                  !reducedMotion && sharedKpi === "requests" && activeKpi === null
                    ? { viewTransitionName: "detail-expand-title" }
                    : undefined
                }
              >
                Requests
              </span>
            </div>
            <div className={styles.kpiValueRow}>
              <span className={styles.kpiValue} data-testid="kpi-requests">
                {Math.round(populated.n).toLocaleString()}
                <span className={styles.kpiUnit}>req</span>
              </span>
              <Sparkline height={18} tone="violet" values={trends.requestSeries} width={56} />
            </div>
            <span className={styles.kpiSub}>{splitSummary || "all resolved from cache"}</span>
          </GlassCard>
          <span className={styles.kpiInfoOverlay}>
            <Tooltip content="Total requests resolved by semantic cache hits, fast tiers, and large tiers.">
              <button
                aria-label="How Requests is calculated"
                className={styles.kpiInfoBtn}
                type="button"
              >
                <PrismIcon name="info" size={14} />
              </button>
            </Tooltip>
          </span>
        </div>

        <div className={styles.kpiCardWrap}>
          <GlassCard
            as="button"
            className={styles.kpiTile}
            data-testid="kpi-card-hit-rate"
            onClick={(event) => {
              openKpi("hit_rate", event.currentTarget);
            }}
            pressable
            style={
              !reducedMotion && sharedKpi === "hit_rate" && activeKpi === null
                ? { viewTransitionName: "detail-expand-card" }
                : undefined
            }
            tint="neutral"
          >
            <div className={styles.kpiTop}>
              <span
                className={styles.kpiLabel}
                style={
                  !reducedMotion && sharedKpi === "hit_rate" && activeKpi === null
                    ? { viewTransitionName: "detail-expand-title" }
                    : undefined
                }
              >
                Cache hit rate
              </span>
            </div>
            <div className={styles.kpiValueRow}>
              <span className={styles.kpiValue} data-testid="kpi-hit-rate">
                {(populated.hit_rate * 100).toFixed(1)}
                <span className={styles.kpiUnit}>%</span>
              </span>
              <Sparkline height={18} tone="teal" values={trends.hitSeries} width={56} />
            </div>
            <KpiDelta
              direction={trends.hitDeltaDirection}
              judgment={trends.hitJudgment}
              text={trends.hitDeltaLabel}
            />
          </GlassCard>
          <span className={styles.kpiInfoOverlay}>
            <Tooltip content="Share of total requests served directly from the semantic cache (cache hits / total requests).">
              <button
                aria-label="How Cache hit rate is calculated"
                className={styles.kpiInfoBtn}
                type="button"
              >
                <PrismIcon name="info" size={14} />
              </button>
            </Tooltip>
          </span>
        </div>

        <div className={styles.kpiCardWrap}>
          <GlassCard
            as="button"
            className={styles.kpiTile}
            data-testid="kpi-card-blocked"
            onClick={(event) => {
              openKpi("blocked", event.currentTarget);
            }}
            pressable
            style={
              !reducedMotion && sharedKpi === "blocked" && activeKpi === null
                ? { viewTransitionName: "detail-expand-card" }
                : undefined
            }
            tint="neutral"
          >
            <div className={styles.kpiTop}>
              <span
                className={styles.kpiLabel}
                style={
                  !reducedMotion && sharedKpi === "blocked" && activeKpi === null
                    ? { viewTransitionName: "detail-expand-title" }
                    : undefined
                }
              >
                Near-misses blocked
              </span>
            </div>
            <div className={styles.kpiValueRow}>
              <span className={styles.kpiValue} data-testid="kpi-blocked">
                {Math.round(populated.blocked).toLocaleString()}
                <span className={styles.kpiUnit}>blocks</span>
              </span>
              <Sparkline height={18} tone="neutral" values={blockSeries} width={56} />
            </div>
            <span className={styles.kpiSub}>
              {guardEnabled
                ? `${((populated.blocked / Math.max(1, populated.n)) * 100).toFixed(1)}% guarded`
                : "slot guard off"}
            </span>
          </GlassCard>
          <span className={styles.kpiInfoOverlay}>
            <Tooltip content="Count of semantically close prompts rejected by Slot Guard because numbers, entities, or negations differed.">
              <button
                aria-label="How Near-misses blocked is calculated"
                className={styles.kpiInfoBtn}
                type="button"
              >
                <PrismIcon name="info" size={14} />
              </button>
            </Tooltip>
          </span>
        </div>

        <div className={styles.kpiCardWrap}>
          <GlassCard
            as="button"
            className={styles.kpiTile}
            data-testid="kpi-card-latency"
            onClick={(event) => {
              openKpi("latency", event.currentTarget);
            }}
            pressable
            style={
              !reducedMotion && sharedKpi === "latency" && activeKpi === null
                ? { viewTransitionName: "detail-expand-card" }
                : undefined
            }
            tint="neutral"
          >
            <div className={styles.kpiTop}>
              <span
                className={styles.kpiLabel}
                style={
                  !reducedMotion && sharedKpi === "latency" && activeKpi === null
                    ? { viewTransitionName: "detail-expand-title" }
                    : undefined
                }
              >
                Latency p50 / p95
              </span>
            </div>
            <div className={styles.kpiValueRow}>
              <span className={styles.kpiValue} data-testid="kpi-latency">
                {populated.p50 < 1000 && populated.p95 < 1000 ? (
                  <>
                    <span style={{ whiteSpace: "nowrap" }}>
                      {Math.round(populated.p50)} / {Math.round(populated.p95)}
                    </span>
                    <span className={styles.kpiUnit}> ms</span>
                  </>
                ) : (
                  <span style={{ whiteSpace: "nowrap" }}>
                    {formatDurationMs(populated.p50)} / {formatDurationMs(populated.p95)}
                  </span>
                )}
              </span>
              <Sparkline height={18} tone="neutral" values={trends.latencySeries} width={56} />
            </div>
            <KpiDelta
              direction={trends.latencyDeltaDirection}
              judgment={trends.latencyJudgment}
              text={trends.latencyDeltaLabel}
            />
          </GlassCard>
          <span className={styles.kpiInfoOverlay}>
            <Tooltip content="50th and 95th percentile gateway turnaround durations across recorded samples.">
              <button
                aria-label="How Latency p50 / p95 is calculated"
                className={styles.kpiInfoBtn}
                type="button"
              >
                <PrismIcon name="info" size={14} />
              </button>
            </Tooltip>
          </span>
        </div>
      </section>

      <section aria-labelledby="charts-section-heading" className={styles.chartsGrid}>
        <h2 className="srOnly" id="charts-section-heading">
          Telemetry charts
        </h2>
        <div className={styles.chartWide}>
          <ErrorBoundary compact fallbackTitle="Cost chart unavailable" onRetry={onRefetchStats}>
            <Suspense fallback={<Skeleton height="15rem" variant="rect" />}>
              <CostChart
                baselineEstimated={populated.baseline_cost_estimated}
                cumBase={populated.cum_base}
                cumCost={populated.cum_cost}
              />
            </Suspense>
          </ErrorBoundary>
        </div>

        <div className={styles.chartHalf}>
          <ErrorBoundary
            compact
            fallbackTitle="Tier breakdown unavailable"
            onRetry={onRefetchStats}
          >
            <Suspense fallback={<Skeleton height="12rem" variant="rect" />}>
              <TierDonut split={populated.split} tiers={tiers} />
            </Suspense>
          </ErrorBoundary>
        </div>

        <div className={styles.chartHalf}>
          <ErrorBoundary
            compact
            fallbackTitle="Latency histogram unavailable"
            onRetry={onRefetchStats}
          >
            <Suspense fallback={<Skeleton height="13rem" variant="rect" />}>
              <LatencyHistogram
                latencies={populated.latencies}
                p50={populated.p50}
                p95={populated.p95}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      </section>
    </>
  );
}
