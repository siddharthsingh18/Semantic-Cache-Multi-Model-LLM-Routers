import { lazy, Suspense, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { GlassCard } from "../../components/GlassCard";
import { HeadlineReveal } from "../../components/HeadlineReveal";
import { Skeleton } from "../../components/Skeleton";
import type { ToastAction, ToastTone } from "../../components/Toast";
import { useConnectionStatus } from "../../lib/connectionStore";
import { formatPercent, formatUsd } from "../../lib/format";
import { useGatewayConfig, useReplay, useReset, useStats } from "../../lib/queries";
import { useStartupSequence } from "../../lib/startupSequence";
import { isPopulatedStats } from "../../lib/types";
import { useTransition } from "../../lib/useTransition";
import type { KpiDetailKey } from "./KpiDetailModal";
import styles from "./OverviewPage.module.css";

const AuthErrorBanner = lazy(() =>
  import("../../components/AuthErrorBanner").then((m) => ({ default: m.AuthErrorBanner })),
);
const ErrorState = lazy(() =>
  import("../../components/ErrorState").then((m) => ({ default: m.ErrorState })),
);
const OverviewPopulatedView = lazy(() =>
  import("./OverviewPopulatedView").then((m) => ({ default: m.OverviewPopulatedView })),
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

function OverviewSkeleton() {
  return (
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
    ? `Saving ${formatPercent(populated.savings)} (${formatUsd(rawSavedTarget)}) against the always-large baseline across ${populated.n.toLocaleString()} ${populated.n === 1 ? "request" : "requests"}${populated.baseline_cost_estimated ? " (baseline estimated)" : ""}.`
    : "Cache hits, guard checks, and routed spend in one view.";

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

      {stats.isPending && <OverviewSkeleton />}

      {stats.isSuccess && !populated && (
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
      )}

      {populated && (
        <Suspense fallback={<OverviewSkeleton />}>
          <OverviewPopulatedView
            activeKpi={activeKpi}
            guardEnabled={guardEnabled}
            onRefetchStats={() => {
              void stats.refetch();
            }}
            onReplay={handleReplay}
            onReset={handleReset}
            onToggleGuard={handleToggleGuard}
            openKpi={openKpi}
            populated={populated}
            reducedMotion={reducedMotion}
            replayPending={replay.isPending}
            resetPending={reset.isPending}
            sharedKpi={sharedKpi}
            startupActive={startup.active}
            startupPhase={startup.phase}
            tiers={config.data?.tiers}
          />
        </Suspense>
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
