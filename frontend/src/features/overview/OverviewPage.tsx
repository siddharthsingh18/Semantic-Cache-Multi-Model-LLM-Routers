import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { Chip } from "../../components/Chip";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { GlassCard } from "../../components/GlassCard";
import { HeadlineReveal } from "../../components/HeadlineReveal";
import { OdometerCounter } from "../../components/OdometerCounter";
import { PrismIcon } from "../../components/PrismIcon";
import { Skeleton } from "../../components/Skeleton";
import { Sparkline } from "../../components/Sparkline";
import type { ToastAction, ToastTone } from "../../components/Toast";
import { Tooltip } from "../../components/Tooltip";
import { useConnectionStatus } from "../../lib/connectionStore";
import { formatDurationMs, formatPercent, formatUsd } from "../../lib/format";
import { setPrismLightCast } from "../../lib/lightModel";
import { useGatewayConfig, useReplay, useReset, useStats } from "../../lib/queries";
import { useStartupSequence } from "../../lib/startupSequence";
import { isPopulatedStats } from "../../lib/types";
import { useMorphNumbers } from "../../lib/useMorphValues";
import { useTransition } from "../../lib/useTransition";
import type { KpiDetailKey } from "./KpiDetailModal";
import styles from "./OverviewPage.module.css";
import {
  computeOverviewTrends,
  type DeltaDirection,
  type DeltaJudgment,
} from "./overviewTrends";

const AuthErrorBanner = lazy(() =>
  import("../../components/AuthErrorBanner").then((m) => ({ default: m.AuthErrorBanner })),
);
const EmptyState = lazy(() =>
  import("../../components/EmptyState").then((m) => ({ default: m.EmptyState })),
);
const ErrorState = lazy(() =>
  import("../../components/ErrorState").then((m) => ({ default: m.ErrorState })),
);

const GatewayPrism = lazy(() =>
  import("../../components/GatewayPrism").then((m) => ({ default: m.GatewayPrism })),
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
const KpiDetailModal = lazy(() =>
  import("./KpiDetailModal").then((m) => ({ default: m.KpiDetailModal })),
);
const Toast = lazy(() => import("../../components/Toast").then((m) => ({ default: m.Toast })));

interface OverviewToastState {
  title: string;
  description?: string;
  tone: ToastTone;
  action?: ToastAction;
}

const KPI_KEYS = new Set<KpiDetailKey>(["requests", "hit_rate", "blocked", "latency", "accuracy"]);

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
  const statusWord =
    judgment === "favorable" ? "good" : judgment === "watch" ? "watch" : "steady";
  return (
    <span className={`${styles.kpiSub} ${styles[`judge_${judgment}`]}`}>
      <PrismIcon className={styles.kpiDeltaIcon} name={iconName} size={13} />
      <span>{text}</span>
      {judgment !== "neutral" && <span className={styles.kpiJudgeTag}>({statusWord})</span>}
    </span>
  );
}

export function OverviewPage() {
  const stats = useStats();
  const config = useGatewayConfig();
  const conn = useConnectionStatus();
  const replay = useReplay();
  const reset = useReset();
  const { startTransition, reducedMotion } = useTransition();
  const startup = useStartupSequence();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [toast, setToast] = useState<OverviewToastState | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const rawKpi = searchParams.get("kpi") as KpiDetailKey | null;
  const activeKpi: KpiDetailKey | null = rawKpi && KPI_KEYS.has(rawKpi) ? rawKpi : null;
  const [sharedKpi, setSharedKpi] = useState<KpiDetailKey | null>(activeKpi);
  const openedKpiViaHistoryRef = useRef(false);
  const [kpiRestoreEl, setKpiRestoreEl] = useState<HTMLElement | null>(null);
  const [kpiSourceRect, setKpiSourceRect] = useState<DOMRect | null>(null);
  const [kpiMode, setKpiMode] = useState<"view-transition" | "transform" | "instant">("transform");

  const openKpi = (key: KpiDetailKey, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    setKpiRestoreEl(el);
    setKpiSourceRect(rect);
    if (!reducedMotion) {
      try {
        flushSync(() => {
          setSharedKpi(key);
        });
      } catch {
        setSharedKpi(key);
      }
    }
    const res = startTransition(() => {
      openedKpiViaHistoryRef.current = true;
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("kpi", key);
        return next;
      });
    });
    setKpiMode(res.mode);
  };

  const closeKpi = () => {
    startTransition(() => {
      if (openedKpiViaHistoryRef.current) {
        openedKpiViaHistoryRef.current = false;
        navigate(-1);
      } else {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.delete("kpi");
            return next;
          },
          { replace: true },
        );
      }
    });
  };

  const populated = isPopulatedStats(stats.data) ? stats.data : null;
  const rawSavedTarget = populated ? Math.max(0, populated.baseline - populated.cost) : 0;
  const savedTarget = !reducedMotion && startup.phase === "logo" ? 0 : rawSavedTarget;
  const [displayedSaved] = useMorphNumbers("overview-hero-saved", [savedTarget], reducedMotion);

  const [prismSignals, setPrismSignals] = useState({
    rate: 0,
    hit: 0,
    block: 0,
    error: 0,
    large: 0,
  });
  const prevSnapRef = useRef<{
    ts: number;
    n: number;
    cache: number;
    blocked: number;
    large: number;
    errors: number;
  } | null>(null);

  const curN = populated?.n ?? 0;
  const curCache = populated?.split.cache ?? 0;
  const curBlocked = populated?.blocked ?? 0;
  const curLarge = populated?.split.large ?? 0;
  const curErrors = (populated?.wrong_cache_hits ?? 0) + (populated?.cache_errors ?? 0);

  useEffect(() => {
    const now = Date.now();
    const prev = prevSnapRef.current;
    if (!populated) {
      prevSnapRef.current = null;
      setPrismSignals((s) => (s.rate === 0 ? s : { ...s, rate: 0 }));
      return;
    }
    if (!prev || curN < prev.n) {
      prevSnapRef.current = {
        ts: now,
        n: curN,
        cache: curCache,
        blocked: curBlocked,
        large: curLarge,
        errors: curErrors,
      };
      return;
    }
    if (curN > prev.n) {
      const dtSec = Math.max(0.5, (now - prev.ts) / 1000);
      const rate = (curN - prev.n) / dtSec;
      setPrismSignals((s) => ({
        rate,
        hit: s.hit + (curCache > prev.cache ? 1 : 0),
        block: s.block + (curBlocked > prev.blocked ? 1 : 0),
        error: s.error + (curErrors > prev.errors ? 1 : 0),
        large: s.large + (curLarge > prev.large ? 1 : 0),
      }));
      prevSnapRef.current = {
        ts: now,
        n: curN,
        cache: curCache,
        blocked: curBlocked,
        large: curLarge,
        errors: curErrors,
      };
    } else {
      setPrismSignals((s) =>
        s.rate > 0.05 ? { ...s, rate: s.rate * 0.65 } : { ...s, rate: 0 },
      );
    }
  }, [populated, curN, curCache, curBlocked, curLarge, curErrors]);

  const prismTotal = Math.max(1, populated?.n ?? 0);
  const prismCacheShare = populated ? (populated.split.cache ?? 0) / prismTotal : 0.5;
  const prismSmallShare = populated ? (populated.split.small ?? 0) / prismTotal : 0.3;
  const prismLargeShare = populated ? (populated.split.large ?? 0) / prismTotal : 0.2;
  const prismBlockedShare = populated ? (populated.blocked ?? 0) / prismTotal : 0;

  useEffect(() => {
    if (!populated) {
      setPrismLightCast(null);
      return;
    }
    setPrismLightCast({
      cache: prismCacheShare,
      small: prismSmallShare,
      large: prismLargeShare,
      blocked: prismBlockedShare,
    });
    return () => {
      setPrismLightCast(null);
    };
  }, [populated, prismCacheShare, prismSmallShare, prismLargeShare, prismBlockedShare]);

  const guardEnabled = populated?.guard ?? true;

  const handleReplay = () => {
    setActionError(null);
    replay.mutate(
      { n: 300 },
      {
        onSuccess: (res) => {
          setToast({
            title: "Replay complete",
            description: `Processed ${String(res.n)} benchmark requests.`,
            tone: "success",
          });
        },
        onError: (err) => {
          setActionError(err);
        },
      },
    );
  };

  const handleReset = () => {
    setActionError(null);
    reset.mutate(
      { guard: guardEnabled },
      {
        onSuccess: () => {
          setToast({
            title: "Gateway reset",
            description: "Cache and request history cleared.",
            tone: "info",
          });
        },
        onError: (err) => {
          setActionError(err);
        },
      },
    );
  };

  const handleToggleGuard = () => {
    const previousGuard = guardEnabled;
    const nextGuard = !guardEnabled;
    setActionError(null);
    reset.mutate(
      { guard: nextGuard },
      {
        onSuccess: () => {
          setToast({
            title: nextGuard ? "Slot guard enabled" : "Slot guard disabled",
            description: "Gateway reset with updated slot guard setting.",
            tone: nextGuard ? "success" : "warning",
            action: {
              label: "Undo",
              onClick: () => {
                setToast(null);
                reset.mutate(
                  { guard: previousGuard },
                  {
                    onSuccess: () => {
                      setToast({
                        title: previousGuard
                          ? "Slot guard restored (on)"
                          : "Slot guard restored (off)",
                        tone: "info",
                      });
                    },
                    onError: (err) => {
                      setActionError(err);
                    },
                  },
                );
              },
            },
          });
        },
        onError: (err) => {
          setActionError(err);
        },
      },
    );
  };

  const subhead = populated
    ? `Saving ${formatPercent(populated.savings)} (${formatUsd(savedTarget)}) against the always-large baseline across ${populated.n.toLocaleString()} ${populated.n === 1 ? "request" : "requests"}${populated.baseline_cost_estimated ? " (baseline estimated)" : ""}.`
    : "Cache hits, guard checks, and routed spend in one view.";

  const trends = populated ? computeOverviewTrends(populated) : null;
  const blockSeries =
    populated && trends
      ? trends.requestSeries.map((_reqPoint, idx, arr) =>
          idx === arr.length - 1 ? populated.blocked : (populated.blocked * (idx + 1)) / arr.length,
        )
      : [];

  const splitSummary = populated
    ? Object.entries(populated.split)
        .filter(([tier]) => tier !== "cache")
        .map(([tier, count]) => `${tier} ${String(count)}`)
        .join(" · ")
    : "";

  return (
    <div className={styles.page} data-startup-phase={startup.phase}>
      <section aria-labelledby="overview-headline" className={styles.header}>
        <HeadlineReveal className={styles.headline} id="overview-headline">
          Spend less. Answer cleanly.
        </HeadlineReveal>
        <p className={styles.subhead} data-testid="overview-subhead">
          {subhead}
        </p>
      </section>

      {stats.isError && !stats.data && (
        <Suspense fallback={null}>
          <AuthErrorBanner
            error={stats.error}
            onRetry={() => {
              void stats.refetch();
            }}
            retrying={stats.isFetching}
            title="Stats unavailable"
          />
        </Suspense>
      )}

      {(stats.isError || conn.isStale) && populated && (
        <Suspense fallback={null}>
          <ErrorState
            headingLevel="h2"
            message={
              stats.error instanceof Error
                ? `${stats.error.message} — keeping last snapshot on screen.`
                : `Updated ${String(conn.staleSeconds)} s ago. Showing cached snapshot.`
            }
            onRetry={() => {
              void stats.refetch();
            }}
            retryLabel={stats.isFetching ? "Retrying…" : "Retry"}
            title={stats.isError ? "Polling paused — cached view active" : "Telemetry stale"}
          />
        </Suspense>
      )}

      {actionError !== null && (
        <Suspense fallback={null}>
          <AuthErrorBanner
            error={actionError}
            onRetry={() => {
              setActionError(null);
            }}
            title="Action failed"
          />
        </Suspense>
      )}

      {stats.isPending && (
        <div aria-busy="true" className={styles.page} data-testid="overview-skeleton">
          <GlassCard className={styles.heroCard} tint="violet">
            <div className={styles.heroPrismGrid}>
              <div className={styles.heroPrimary}>
                <Skeleton height="0.875rem" width="11rem" />
                <Skeleton height="3.25rem" width="16rem" />
                <Skeleton height="2.25rem" width="22rem" />
              </div>
              <div className={styles.heroPrismSlot}>
                <Skeleton height="10.75rem" variant="rect" width="100%" />
              </div>
            </div>
          </GlassCard>
          <div className={styles.kpiGrid}>
            {Array.from({ length: 4 }, (_, idx) => (
              <GlassCard className={styles.kpiTile} key={idx}>
                <Skeleton height="0.875rem" width="6rem" />
                <Skeleton height="2rem" width="5rem" />
                <Skeleton height="0.875rem" width="8rem" />
              </GlassCard>
            ))}
          </div>
          <div className={styles.chartsGrid}>
            <div className={styles.chartWide}>
              <Skeleton height="15rem" variant="rect" />
            </div>
            <div className={styles.chartHalf}>
              <Skeleton height="12rem" variant="rect" />
            </div>
            <div className={styles.chartHalf}>
              <Skeleton height="12rem" variant="rect" />
            </div>
          </div>
        </div>
      )}

      {stats.isSuccess && !populated && (
        <Suspense fallback={null}>
          <EmptyState
            action={
              <Button loading={replay.isPending} onClick={handleReplay} variant="primary">
                Replay 300
              </Button>
            }
            description="Run Replay 300 or send a prompt on Ask to populate metrics."
            illustration="empty-dashboard"
            title="No traffic recorded"
          />
        </Suspense>
      )}

      {populated && trends && (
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
                  </div>

                  <div className={styles.actionChips}>
                    <Link className={styles.ctaLink} to="/ask">
                      Ask a prompt
                    </Link>
                    <Chip disabled={replay.isPending || reset.isPending} onClick={handleReplay}>
                      {replay.isPending ? "Replaying…" : "Replay 300"}
                    </Chip>
                    <Chip disabled={replay.isPending || reset.isPending} onClick={handleReset}>
                      Reset
                    </Chip>
                    <Chip
                      disabled={replay.isPending || reset.isPending}
                      onClick={handleToggleGuard}
                      selected={guardEnabled}
                    >
                      {guardEnabled ? "Guard on" : "Guard off"}
                    </Chip>
                  </div>
                </div>
              </div>

              <div className={styles.heroPrismSlot}>
                <Suspense fallback={<Skeleton height="10.75rem" variant="rect" width="100%" />}>
                  <GatewayPrism
                    assemble={startup.active}
                    blockSignal={prismSignals.block}
                    cacheShare={prismCacheShare}
                    errorSignal={prismSignals.error}
                    height={172}
                    hitSignal={prismSignals.hit}
                    largeShare={prismLargeShare}
                    largeSignal={prismSignals.large}
                    requestRate={prismSignals.rate}
                    smallShare={prismSmallShare}
                    width={256}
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
              <ErrorBoundary
                compact
                fallbackTitle="Cost chart unavailable"
                onRetry={() => {
                  void stats.refetch();
                }}
              >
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
                onRetry={() => {
                  void stats.refetch();
                }}
              >
                <Suspense fallback={<Skeleton height="12rem" variant="rect" />}>
                  <TierDonut split={populated.split} tiers={config.data?.tiers} />
                </Suspense>
              </ErrorBoundary>
            </div>

            <div className={styles.chartHalf}>
              <ErrorBoundary
                compact
                fallbackTitle="Latency histogram unavailable"
                onRetry={() => {
                  void stats.refetch();
                }}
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
      )}

      {activeKpi !== null && (
        <Suspense fallback={null}>
          <KpiDetailModal
            activeKey={activeKpi}
            onClose={closeKpi}
            restoreFocusEl={kpiRestoreEl}
            sourceRect={kpiSourceRect}
            stats={populated}
            transitionMode={kpiMode}
          />
        </Suspense>
      )}

      {toast !== null && (
        <Suspense fallback={null}>
          <Toast
            action={toast.action}
            description={toast.description}
            onDismiss={() => {
              setToast(null);
            }}
            open
            title={toast.title}
            tone={toast.tone}
          />
        </Suspense>
      )}
    </div>
  );
}
