import { useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AuthErrorBanner,
  Badge,
  BrandMark,
  Button,
  CacheHeatStrip,
  CostChart,
  EmptyState,
  ErrorBoundary,
  GatewayOrb,
  GlassCard,
  HeadlineReveal,
  LatencyHistogram,
  OdometerCounter,
  RequestFlowDiagram,
  Skeleton,
  Spinner,
  StatusIcon,
  TierDonut,
  Toast,
  type ToastAction,
  type ToastTone,
} from "../../components";
import { formatPercent, formatUsd } from "../../lib/format";
import { useRegisterAnimation } from "../../lib/frameBudget";
import {
  type TelemetrySample,
  evaluateMilestones,
  saveCelebratedMilestones,
} from "../../lib/milestones";
import { queryKeys, useReplay, useReset, useStats } from "../../lib/queries";
import { isPopulatedStats } from "../../lib/types";
import { useStaleFlag } from "../../lib/useConnectionStatus";
import { useOrbParallax } from "../../lib/useScrollEffects";
import { type SharedElementSpec, useTransition } from "../../lib/useTransition";
const OverviewDetailModal = lazy(() =>
  import("./OverviewDetailModal").then((m) => ({ default: m.OverviewDetailModal })),
);
import {
  OVERVIEW_DETAIL_META,
  type OverviewDetailKey,
  parseOverviewDetailKey,
} from "./overviewDetailMeta";
import styles from "./OverviewPage.module.css";

interface OverviewToastState {
  title: string;
  description?: string;
  tone: ToastTone;
  action?: ToastAction;
}

export function OverviewPage() {
  const qc = useQueryClient();
  const stats = useStats({ pollMs: 2000 });
  const replay = useReplay();
  const reset = useReset();
  const stale = useStaleFlag(stats.dataUpdatedAt, Boolean(stats.data));
  const [toast, setToast] = useState<OverviewToastState | null>(null);
  const [milestoneToast, setMilestoneToast] = useState<OverviewToastState | null>(null);
  const [milestoneBurstActive, setMilestoneBurstActive] = useState(false);
  const milestoneBurstTimerRef = useRef<number | null>(null);
  const prevMilestoneSampleRef = useRef<TelemetrySample | null>(null);
  const [requestRateRpm, setRequestRateRpm] = useState(0);
  const rateSampleRef = useRef<{ n: number | null; ts: number }>({ n: null, ts: 0 });

  const currentN = stats.isSuccess ? stats.data.n : null;
  useEffect(() => {
    if (currentN === null) return;
    const now = Date.now();
    const prev = rateSampleRef.current;
    if (prev.n === null) {
      rateSampleRef.current = { n: currentN, ts: now };
      if (currentN > 0) {
        setRequestRateRpm(Math.min(180, currentN));
      }
      return;
    }
    if (currentN === 0) {
      rateSampleRef.current = { n: 0, ts: now };
      setRequestRateRpm(0);
      return;
    }
    if (currentN > prev.n) {
      const elapsedMin = Math.max(1 / 60, (now - prev.ts) / 60_000);
      const rpm = Math.round((currentN - prev.n) / elapsedMin);
      rateSampleRef.current = { n: currentN, ts: now };
      setRequestRateRpm(Math.min(1800, rpm));
      return;
    }
    if (currentN < prev.n) {
      rateSampleRef.current = { n: currentN, ts: now };
      setRequestRateRpm(0);
      return;
    }
    rateSampleRef.current = { n: currentN, ts: now };
    setRequestRateRpm((prevRate) => (prevRate < 2 ? 0 : Math.round(prevRate * 0.6)));
  }, [currentN, stats.dataUpdatedAt]);

  const populated = stats.data && isPopulatedStats(stats.data) ? stats.data : null;
  const splitMap = populated ? new Map(Object.entries(populated.split)) : null;
  const smallCount = splitMap?.get("small") ?? 0;
  const largeCount = splitMap?.get("large") ?? 0;
  const cacheCount = splitMap?.get("cache") ?? 0;
  const savedTarget = populated ? Math.max(0, populated.baseline - populated.cost) : 0;
  const guardEnabled = populated?.guard ?? true;
  const hitPctText = formatPercent(populated?.hit_rate ?? 0);
  const hitNum = hitPctText.endsWith("%") ? hitPctText.slice(0, -1) : hitPctText;
  const accPctText = formatPercent(populated?.accuracy ?? 0, 1);
  const accNum = accPctText.endsWith("%") ? accPctText.slice(0, -1) : accPctText;

  const {
    isSupported: vtSupported,
    navigate,
    reducedMotion,
    registerSharedHandler,
  } = useTransition();

  useRegisterAnimation("hero-milestone-burst", milestoneBurstActive && !reducedMotion);

  useEffect(() => {
    if (!stats.isSuccess) return;
    if (!populated) {
      prevMilestoneSampleRef.current = { savedUsd: 0, hitRate: 0 };
      return;
    }

    const nextSample: TelemetrySample = {
      savedUsd: savedTarget,
      hitRate: populated.hit_rate,
    };
    const prevSample = prevMilestoneSampleRef.current;
    prevMilestoneSampleRef.current = nextSample;

    const trigger = evaluateMilestones({
      prev: prevSample,
      next: nextSample,
      reducedMotion,
    });
    if (!trigger) return;

    saveCelebratedMilestones(trigger.keys);
    setMilestoneBurstActive(true);
    if (milestoneBurstTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(milestoneBurstTimerRef.current);
    }
    if (typeof window !== "undefined") {
      milestoneBurstTimerRef.current = window.setTimeout(() => {
        milestoneBurstTimerRef.current = null;
        setMilestoneBurstActive(false);
      }, 980);
    }
    setMilestoneToast({
      title: trigger.title,
      description: trigger.description,
      tone: "success",
    });
  }, [stats.isSuccess, populated, savedTarget, reducedMotion]);

  useEffect(() => {
    return () => {
      if (milestoneBurstTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(milestoneBurstTimerRef.current);
      }
    };
  }, []);
  const [searchParams] = useSearchParams();
  const activeDetailKey = parseOverviewDetailKey(searchParams.get("detail"));
  const [usedDetailVt, setUsedDetailVt] = useState(false);
  const openedDetailInSessionRef = useRef(false);
  const activeDetailRef = useRef<OverviewDetailKey | null>(activeDetailKey);
  activeDetailRef.current = activeDetailKey;

  const heroOrbRef = useRef<HTMLDivElement | null>(null);
  useOrbParallax(heroOrbRef, 24);

  const kpiCardRefs = useRef<Map<OverviewDetailKey, HTMLElement>>(new Map());
  const kpiTitleRefs = useRef<Map<OverviewDetailKey, HTMLElement>>(new Map());
  const kpiGlowRefs = useRef<Map<OverviewDetailKey, HTMLElement>>(new Map());

  const setMapRef = (
    map: Map<OverviewDetailKey, HTMLElement>,
    key: OverviewDetailKey,
    el: HTMLElement | null,
  ) => {
    if (el) {
      map.set(key, el);
    } else {
      map.delete(key);
    }
  };

  const resolveDetailSpec = useCallback((key: string): SharedElementSpec | null => {
    const parsed = parseOverviewDetailKey(key);
    if (!parsed) return null;
    const card = kpiCardRefs.current.get(parsed) ?? null;
    if (!card) return null;
    return {
      prefix: "overview-detail",
      card,
      title: kpiTitleRefs.current.get(parsed) ?? null,
      glow: kpiGlowRefs.current.get(parsed) ?? null,
    };
  }, []);

  useEffect(() => {
    return registerSharedHandler({
      id: "overview-detail",
      getKey: (loc) => {
        if (loc.pathname !== "/") return null;
        return parseOverviewDetailKey(new URLSearchParams(loc.search).get("detail"));
      },
      resolveSpec: resolveDetailSpec,
    });
  }, [registerSharedHandler, resolveDetailSpec]);

  const prevDetailRef = useRef<OverviewDetailKey | null>(activeDetailKey);
  useEffect(() => {
    const prev = prevDetailRef.current;
    prevDetailRef.current = activeDetailKey;
    if (prev && !activeDetailKey) {
      setUsedDetailVt(false);
      kpiCardRefs.current.get(prev)?.focus();
    }
  }, [activeDetailKey]);

  const openDetail = (key: OverviewDetailKey) => {
    openedDetailInSessionRef.current = true;
    const sourceSpec = resolveDetailSpec(key);
    setUsedDetailVt(vtSupported && !reducedMotion && Boolean(sourceSpec?.card));
    navigate(`/?detail=${encodeURIComponent(key)}`, {
      kind: "shared",
      source: sourceSpec,
    });
  };

  const closeDetail = useCallback(() => {
    if (!activeDetailRef.current) return;
    if (openedDetailInSessionRef.current) {
      openedDetailInSessionRef.current = false;
      navigate(-1);
      return;
    }
    navigate("/", { kind: "shared" });
  }, [navigate]);

  const handleReplay = () => {
    setToast({
      title: "Replay started",
      description: "Simulating 300 requests through the gateway…",
      tone: "info",
    });
    replay.mutate(
      { n: 300 },
      {
        onSuccess: (res) => {
          setToast({
            title: "Replay complete",
            description: `Replayed ${String(res.n)} requests through the gateway.`,
            tone: "success",
            action: {
              label: "Undo",
              onClick: () => {
                handleReset();
              },
            },
          });
        },
        onError: () => {
          setToast(null);
        },
      },
    );
  };

  const handleReset = () => {
    reset.mutate(
      { guard: guardEnabled },
      {
        onSuccess: () => {
          setToast({
            title: "Reset done",
            description: "Gateway cache and request log cleared.",
            tone: "success",
          });
        },
      },
    );
  };

  const applyGuardState = (nextGuard: boolean) => {
    reset.mutate(
      { guard: nextGuard },
      {
        onSuccess: () => {
          setToast({
            title: nextGuard ? "Slot guard enabled" : "Slot guard disabled",
            description: "Gateway reset with updated slot guard setting.",
            tone: "success",
            action: {
              label: "Undo",
              onClick: () => {
                applyGuardState(!nextGuard);
              },
            },
          });
        },
      },
    );
  };

  const handleToggleGuard = () => {
    applyGuardState(!guardEnabled);
  };

  return (
    <div className={styles.page}>
      <section aria-labelledby="home-headline" className={styles.heroHeader}>
        <HeadlineReveal
          className={styles.headline}
          id="home-headline"
          text="Spend less. Answer faster."
        />
        <p className={styles.subhead}>
          {populated
            ? `Saving ${formatPercent(populated.savings)} (${formatUsd(savedTarget)}) against the always-large baseline across ${populated.n.toLocaleString()} requests${populated.baseline_cost_estimated ? " (baseline estimated)" : ""}.`
            : "Semantic cache with YAML slot protection and calibrated model routing."}
        </p>
      </section>

      {stats.isPending && (
        <div aria-busy="true" className={styles.page} data-testid="overview-skeleton">
          <GlassCard
            backdropBlur
            className={styles.heroCard}
            enterIndex={0}
            enterRole="hero"
            tint="violet"
          >
            <div className={styles.heroBody}>
              <div className={styles.skeletonLogoRow}>
                <BrandMark animated decorative loading size={34} />
                <Skeleton height="1.5rem" variant="text" width="11rem" />
              </div>
              <Skeleton height="4.25rem" variant="rect" width="14rem" />
              <Skeleton height="1.75rem" variant="rect" width="15rem" />
              <Skeleton height="2.75rem" variant="rect" width="100%" />
            </div>
            <div className={styles.heroOrbCol}>
              <Skeleton height="10.5rem" variant="circle" width="10.5rem" />
            </div>
          </GlassCard>
          <div className={styles.kpiGrid}>
            {Array.from({ length: 5 }, (_, idx) => (
              <GlassCard className={styles.kpiTile} key={idx}>
                <Skeleton variant="text" width="55%" />
                <Skeleton height="1.75rem" variant="rect" width="70%" />
                <Skeleton variant="text" width="80%" />
              </GlassCard>
            ))}
          </div>
        </div>
      )}

      {stats.isError && !stats.data && (
        <AuthErrorBanner
          error={stats.error}
          onRetry={() => {
            void stats.refetch();
            void qc.refetchQueries({ queryKey: queryKeys.health });
          }}
          retrying={stats.isFetching}
          title="Stats unavailable"
        />
      )}

      {stats.isSuccess && !populated && (
        <EmptyState
          action={
            <Button loading={replay.isPending} onClick={handleReplay} variant="primary">
              Replay 300
            </Button>
          }
          description="Send a prompt or replay 300 sample requests to see cache hits and savings."
          illustration="empty-dashboard"
          title="No traffic yet"
        />
      )}

      {populated && (
        <>
          <GlassCard
            backdropBlur
            className={
              milestoneBurstActive && !reducedMotion
                ? `${styles.heroCard} ${styles.heroCardBurst}`
                : styles.heroCard
            }
            data-milestone-burst={milestoneBurstActive && !reducedMotion ? "true" : "false"}
            enterIndex={0}
            enterRole="hero"
            tint="violet"
          >
            {milestoneBurstActive && !reducedMotion && (
              <span
                aria-hidden="true"
                className={styles.heroMilestoneBurst}
                data-testid="hero-milestone-burst"
              />
            )}
            <div className={styles.heroBody}>
              <div className={styles.heroTopRow}>
                <span className={styles.heroEyebrow}>Money saved vs always-large</span>
                <div className={styles.heroBadges}>
                  {stale.isStale && (
                    <Badge data-testid="overview-stale-badge" tone="warning">
                      Stale · {String(stale.staleSeconds)}s ago
                    </Badge>
                  )}
                  <Badge tone="cache">{formatPercent(populated.savings)} cheaper</Badge>
                </div>
              </div>

              <div className={styles.heroMetricRow}>
                <OdometerCounter
                  className={styles.heroAmount}
                  data-testid="hero-saved"
                  value={formatUsd(savedTarget)}
                />
                <span className={styles.heroUnit}>
                  saved ({formatUsd(populated.cost)} spent vs {formatUsd(populated.baseline)}{" "}
                  baseline
                  {populated.baseline_cost_estimated ? " est." : ""})
                </span>
              </div>

              <div aria-label="Gateway signal counts" className={styles.heroSignalsRow}>
                <Badge icon={<StatusIcon kind="hit" size={12} />} tone="cache">
                  {Math.round(cacheCount).toLocaleString()} hits
                </Badge>
                <Badge
                  icon={<StatusIcon kind="block" size={12} />}
                  tone={populated.blocked > 0 ? "warning" : "neutral"}
                >
                  {Math.round(populated.blocked).toLocaleString()} blocked
                </Badge>
                <Badge
                  icon={<StatusIcon kind="error" size={12} />}
                  tone={
                    populated.cache_errors + (populated.wrong_cache_hits ?? 0) > 0
                      ? "danger"
                      : "neutral"
                  }
                >
                  {Math.round(
                    populated.cache_errors + (populated.wrong_cache_hits ?? 0),
                  ).toLocaleString()}{" "}
                  errors
                </Badge>
              </div>

              <div className={styles.heroFooter}>
                <span className={styles.heroMeta}>
                  {stats.isFetching ? "Refreshing stats…" : "Live polling · 2s while tab visible"}
                </span>
                <Link className={styles.heroCta} to="/ask">
                  Ask a prompt
                </Link>
              </div>
            </div>

            <div className={styles.heroOrbCol} ref={heroOrbRef}>
              <ErrorBoundary compact fallbackTitle="Orb unavailable" resetKey={stats.dataUpdatedAt}>
                <GatewayOrb
                  cacheHits={cacheCount}
                  guardBlocks={populated.blocked}
                  largeCalls={largeCount}
                  requestRateRpm={replay.isPending ? Math.max(120, requestRateRpm) : requestRateRpm}
                />
              </ErrorBoundary>
            </div>
          </GlassCard>

          <section aria-label="Gateway KPIs" className={styles.kpiGrid}>
            <GlassCard
              className={styles.kpiTile}
              elementRef={(el) => {
                setMapRef(kpiCardRefs.current, "requests", el);
              }}
              enterIndex={1}
              onClick={() => {
                openDetail("requests");
              }}
              pressable
              tint={OVERVIEW_DETAIL_META.requests.tint}
            >
              <div className={styles.kpiTop}>
                <span
                  className={styles.kpiLabel}
                  ref={(el) => {
                    setMapRef(kpiTitleRefs.current, "requests", el);
                  }}
                >
                  Requests
                </span>
                <span
                  aria-hidden="true"
                  className={styles.kpiGlow}
                  data-tint={OVERVIEW_DETAIL_META.requests.tint}
                  ref={(el) => {
                    setMapRef(kpiGlowRefs.current, "requests", el);
                  }}
                />
              </div>
              <OdometerCounter
                className={styles.kpiValue}
                value={Math.round(populated.n).toLocaleString()}
              />
              <span className={styles.kpiSub}>
                small {Math.round(smallCount)} · large {Math.round(largeCount)}
              </span>
            </GlassCard>

            <GlassCard
              className={styles.kpiTile}
              elementRef={(el) => {
                setMapRef(kpiCardRefs.current, "cache", el);
              }}
              enterIndex={2}
              onClick={() => {
                openDetail("cache");
              }}
              pressable
              tint={OVERVIEW_DETAIL_META.cache.tint}
            >
              <div className={styles.kpiTop}>
                <span
                  className={styles.kpiLabel}
                  ref={(el) => {
                    setMapRef(kpiTitleRefs.current, "cache", el);
                  }}
                >
                  Cache hit rate
                </span>
                <span
                  aria-hidden="true"
                  className={styles.kpiGlow}
                  data-tint={OVERVIEW_DETAIL_META.cache.tint}
                  ref={(el) => {
                    setMapRef(kpiGlowRefs.current, "cache", el);
                  }}
                />
              </div>
              <span className={styles.kpiValue}>
                <OdometerCounter value={hitNum} />
                <span className={styles.kpiUnit}>%</span>
              </span>
              <span className={styles.kpiSub}>
                {Math.round(cacheCount).toLocaleString()} cache hits
              </span>
            </GlassCard>

            <GlassCard
              className={styles.kpiTile}
              elementRef={(el) => {
                setMapRef(kpiCardRefs.current, "guard", el);
              }}
              enterIndex={3}
              onClick={() => {
                openDetail("guard");
              }}
              pressable
              tint={OVERVIEW_DETAIL_META.guard.tint}
            >
              <div className={styles.kpiTop}>
                <span
                  className={styles.kpiLabel}
                  ref={(el) => {
                    setMapRef(kpiTitleRefs.current, "guard", el);
                  }}
                >
                  Near-misses blocked
                </span>
                <span
                  aria-hidden="true"
                  className={styles.kpiGlow}
                  data-tint={OVERVIEW_DETAIL_META.guard.tint}
                  ref={(el) => {
                    setMapRef(kpiGlowRefs.current, "guard", el);
                  }}
                />
              </div>
              <OdometerCounter
                className={styles.kpiValue}
                value={Math.round(populated.blocked).toLocaleString()}
              />
              <span className={styles.kpiSub}>
                {guardEnabled ? "by slot guard" : "slot guard off"}
              </span>
            </GlassCard>

            <GlassCard
              className={styles.kpiTile}
              elementRef={(el) => {
                setMapRef(kpiCardRefs.current, "latency", el);
              }}
              enterIndex={4}
              onClick={() => {
                openDetail("latency");
              }}
              pressable
              tint={OVERVIEW_DETAIL_META.latency.tint}
            >
              <div className={styles.kpiTop}>
                <span
                  className={styles.kpiLabel}
                  ref={(el) => {
                    setMapRef(kpiTitleRefs.current, "latency", el);
                  }}
                >
                  Latency p50 / p95
                </span>
                <span
                  aria-hidden="true"
                  className={styles.kpiGlow}
                  data-tint={OVERVIEW_DETAIL_META.latency.tint}
                  ref={(el) => {
                    setMapRef(kpiGlowRefs.current, "latency", el);
                  }}
                />
              </div>
              <span className={styles.kpiValue}>
                <OdometerCounter value={String(Math.round(populated.p50))} /> /{" "}
                <OdometerCounter value={String(Math.round(populated.p95))} />
                <span className={styles.kpiUnit}> ms</span>
              </span>
              <span className={styles.kpiSub}>median / 95th percentile</span>
            </GlassCard>

            <GlassCard
              className={styles.kpiTile}
              elementRef={(el) => {
                setMapRef(kpiCardRefs.current, "accuracy", el);
              }}
              enterIndex={5}
              onClick={() => {
                openDetail("accuracy");
              }}
              pressable
              tint={OVERVIEW_DETAIL_META.accuracy.tint}
            >
              <div className={styles.kpiTop}>
                <span
                  className={styles.kpiLabel}
                  ref={(el) => {
                    setMapRef(kpiTitleRefs.current, "accuracy", el);
                  }}
                >
                  Accuracy
                </span>
                <span
                  aria-hidden="true"
                  className={styles.kpiGlow}
                  data-tint={OVERVIEW_DETAIL_META.accuracy.tint}
                  ref={(el) => {
                    setMapRef(kpiGlowRefs.current, "accuracy", el);
                  }}
                />
              </div>
              {populated.accuracy === null ? (
                <>
                  <span className={styles.kpiValueMuted}>not measured</span>
                  <span className={styles.kpiSub}>live mode (no ground truth)</span>
                </>
              ) : (
                <>
                  <span className={styles.kpiValue}>
                    <OdometerCounter value={accNum} />
                    <span className={styles.kpiUnit}>%</span>
                  </span>
                  <span className={styles.kpiSub}>
                    {populated.wrong_cache_hits
                      ? `${String(populated.wrong_cache_hits)} wrong cache hits`
                      : "0 wrong cache hits"}
                  </span>
                </>
              )}
            </GlassCard>
          </section>

          <section aria-labelledby="charts-heading" className={styles.chartsGrid}>
            <h2 className={styles.srOnly} id="charts-heading">
              Gateway analytics charts
            </h2>
            <div className={styles.chartWide}>
              <ErrorBoundary
                compact
                fallbackTitle="Request flow unavailable"
                onRetry={() => {
                  void stats.refetch();
                }}
                resetKey={stats.dataUpdatedAt}
              >
                <RequestFlowDiagram
                  blocked={populated.blocked}
                  guardEnabled={guardEnabled}
                  hitRate={populated.hit_rate}
                  requestRateRpm={replay.isPending ? Math.max(120, requestRateRpm) : requestRateRpm}
                  split={populated.split}
                  total={populated.n}
                />
              </ErrorBoundary>
            </div>
            <div className={styles.chartWide}>
              <ErrorBoundary
                compact
                fallbackTitle="Heat strip unavailable"
                onRetry={() => {
                  void stats.refetch();
                }}
                resetKey={stats.dataUpdatedAt}
              >
                <CacheHeatStrip
                  cumBase={populated.cum_base}
                  cumCost={populated.cum_cost}
                  hitRate={populated.hit_rate}
                  hitSeries={populated.hit_series}
                  latencies={populated.latencies}
                  total={populated.n}
                />
              </ErrorBoundary>
            </div>
            <div className={styles.chartWide}>
              <ErrorBoundary
                compact
                fallbackTitle="Spend chart unavailable"
                onRetry={() => {
                  void stats.refetch();
                }}
                resetKey={stats.dataUpdatedAt}
              >
                <CostChart
                  baselineEstimated={populated.baseline_cost_estimated}
                  cumBase={populated.cum_base}
                  cumCost={populated.cum_cost}
                />
              </ErrorBoundary>
            </div>
            <ErrorBoundary
              compact
              fallbackTitle="Tier split unavailable"
              onRetry={() => {
                void stats.refetch();
              }}
              resetKey={stats.dataUpdatedAt}
            >
              <TierDonut split={populated.split} />
            </ErrorBoundary>
            <ErrorBoundary
              compact
              fallbackTitle="Latency chart unavailable"
              onRetry={() => {
                void stats.refetch();
              }}
              resetKey={stats.dataUpdatedAt}
            >
              <LatencyHistogram
                latencies={populated.latencies}
                p50={populated.p50}
                p95={populated.p95}
              />
            </ErrorBoundary>
          </section>
        </>
      )}

      {stats.isError && stats.data && (
        <AuthErrorBanner
          error={stats.error}
          onRetry={() => {
            void stats.refetch();
            void qc.refetchQueries({ queryKey: queryKeys.health });
          }}
          retrying={stats.isFetching}
          title="Refresh paused"
        />
      )}

      <section aria-labelledby="modes-heading" className={styles.modesSection}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle} id="modes-heading">
            Gateway modes
          </h2>
          <span className={styles.sectionHint}>
            Run traffic replays, toggle slot guard, or reset
          </span>
        </div>

        <div className={styles.modeStrip}>
          <GlassCard
            className={styles.modeChip}
            disabled={replay.isPending}
            enterIndex={0}
            onClick={handleReplay}
            pressable
            tint="violet"
          >
            <div className={styles.modeTop}>
              <span aria-hidden="true" className={styles.modeIcon}>
                {replay.isPending ? <Spinner decorative size="sm" /> : "▶"}
              </span>
              <Badge tone="neutral">traffic</Badge>
            </div>
            <div>
              <div className={styles.modeTitle}>
                {replay.isPending ? "Replaying…" : "Replay 300"}
              </div>
              <div className={styles.modeSub}>Simulate 300 prompts</div>
            </div>
          </GlassCard>

          <GlassCard
            aria-pressed={guardEnabled}
            className={styles.modeChip}
            disabled={reset.isPending}
            enterIndex={1}
            onClick={handleToggleGuard}
            pressable
            tint="teal"
          >
            <div className={styles.modeTop}>
              <span aria-hidden="true" className={styles.modeIcon}>
                ◈
              </span>
              <Badge tone={guardEnabled ? "cache" : "warning"}>{guardEnabled ? "on" : "off"}</Badge>
            </div>
            <div>
              <div className={styles.modeTitle}>Guard {guardEnabled ? "on" : "off"}</div>
              <div className={styles.modeSub}>Toggle slot guard</div>
            </div>
          </GlassCard>

          <GlassCard
            className={styles.modeChip}
            disabled={reset.isPending}
            enterIndex={2}
            onClick={handleReset}
            pressable
            tint="indigo"
          >
            <div className={styles.modeTop}>
              <span aria-hidden="true" className={styles.modeIcon}>
                {reset.isPending ? <Spinner decorative size="sm" /> : "↺"}
              </span>
              <Badge tone="neutral">state</Badge>
            </div>
            <div>
              <div className={styles.modeTitle}>Reset</div>
              <div className={styles.modeSub}>Clear cache &amp; log</div>
            </div>
          </GlassCard>
        </div>
      </section>

      {replay.isError && (
        <AuthErrorBanner error={replay.error} title="Replay requires admin token" />
      )}
      {reset.isError && <AuthErrorBanner error={reset.error} title="Reset requires admin token" />}

      {activeDetailKey !== null && (
        <Suspense fallback={null}>
          <OverviewDetailModal
            detailKey={activeDetailKey}
            onClose={closeDetail}
            stats={populated}
            usedViewTransition={usedDetailVt}
          />
        </Suspense>
      )}

      <Toast
        action={toast?.action}
        description={toast?.description}
        onDismiss={() => {
          setToast(null);
        }}
        open={toast !== null}
        title={toast?.title ?? ""}
        tone={toast?.tone ?? "success"}
      />

      {milestoneToast !== null && !reducedMotion && (
        <div className={styles.milestoneToastWrap} data-testid="milestone-toast">
          <Toast
            autoHideMs={5500}
            className={styles.milestoneToast}
            description={milestoneToast.description}
            onDismiss={() => {
              setMilestoneToast(null);
            }}
            open
            title={milestoneToast.title}
            tone={milestoneToast.tone}
          />
        </div>
      )}
    </div>
  );
}
