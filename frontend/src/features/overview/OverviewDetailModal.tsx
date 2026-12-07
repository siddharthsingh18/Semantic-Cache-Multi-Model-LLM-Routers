import { type KeyboardEvent, useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Badge, Button, GlassCard } from "../../components";
import { formatPercent, formatUsd } from "../../lib/format";
import type { StatsPopulatedResponse } from "../../lib/types";
import { useFocusTrap } from "../../lib/useFocusTrap";
import { useTransition } from "../../lib/useTransition";
import { OVERVIEW_DETAIL_META, type OverviewDetailKey } from "./overviewDetailMeta";
import styles from "./OverviewPage.module.css";

export interface OverviewDetailModalProps {
  detailKey: OverviewDetailKey | null;
  stats: StatsPopulatedResponse | null;
  usedViewTransition?: boolean;
  onClose: () => void;
}

export function OverviewDetailModal({
  detailKey,
  stats,
  usedViewTransition = false,
  onClose,
}: OverviewDetailModalProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const { getSharedStyles, reducedMotion } = useTransition();

  useFocusTrap(panelRef, Boolean(detailKey), {
    initialFocusRef: closeRef,
    onClose,
    restoreFocus: false,
  });

  useLayoutEffect(() => {
    if (!detailKey) return;
    const panel = panelRef.current;
    if (!panel || typeof panel.animate !== "function") return;
    if (usedViewTransition && !reducedMotion) return;

    const anim = panel.animate(
      reducedMotion
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: "translate3d(0, 12px, 0) scale(0.97)" },
            { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
          ],
      {
        duration: reducedMotion ? 120 : 240,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      },
    );
    return () => {
      anim.cancel();
    };
  }, [detailKey, reducedMotion, usedViewTransition]);

  if (!detailKey) {
    return null;
  }

  const meta = OVERVIEW_DETAIL_META[detailKey];
  const shared = getSharedStyles("overview-detail", true);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  };

  const cacheCount = stats?.split.cache ?? 0;
  const smallCount = stats?.split.small ?? 0;
  const largeCount = stats?.split.large ?? 0;
  const totalSavedUsd = stats ? Math.max(0, stats.baseline - stats.cost) : 0;

  const dialogTree = (
    <div
      className={styles.detailBackdrop}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        aria-labelledby={titleId}
        aria-modal="true"
        className={styles.detailDialogWrap}
        onKeyDown={handleKeyDown}
        ref={panelRef}
        role="dialog"
        tabIndex={-1}
      >
        <GlassCard className={styles.detailCard} style={shared?.card} tint={meta.tint}>
          <div className={styles.detailHeader}>
            <div className={styles.detailTitleCluster}>
              <span className={styles.detailGlow} data-tint={meta.tint} style={shared?.glow}>
                <Badge tone={meta.badgeTone}>{meta.badgeLabel}</Badge>
              </span>
              <h2 className={styles.detailTitle} id={titleId} style={shared?.title}>
                {meta.title}
              </h2>
            </div>
            <Button
              aria-label="Close metric detail"
              onClick={onClose}
              ref={closeRef}
              variant="icon"
            >
              ✕
            </Button>
          </div>

          {!stats ? (
            <p className={styles.detailLead}>
              Loading live gateway telemetry or replay traffic to inspect this metric.
            </p>
          ) : (
            <div className={styles.detailBody}>
              {detailKey === "requests" && (
                <>
                  <p className={styles.detailLead}>
                    {stats.n.toLocaleString()} total routed prompts across cache, small, and large
                    tiers.
                  </p>
                  <dl className={styles.detailMetrics}>
                    <div>
                      <dt>Served from cache</dt>
                      <dd>{cacheCount.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt>Small model calls</dt>
                      <dd>{smallCount.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt>Large model calls</dt>
                      <dd>{largeCount.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt>Total gateway spend</dt>
                      <dd>{formatUsd(stats.cost)}</dd>
                    </div>
                  </dl>
                </>
              )}

              {detailKey === "cache" && (
                <>
                  <p className={styles.detailLead}>
                    {formatPercent(stats.hit_rate, 1)} of queries matched the semantic cache without
                    calling an upstream model.
                  </p>
                  <dl className={styles.detailMetrics}>
                    <div>
                      <dt>Cache hits</dt>
                      <dd>{cacheCount.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt>Baseline spend</dt>
                      <dd>{formatUsd(stats.baseline)}</dd>
                    </div>
                    <div>
                      <dt>Estimated savings</dt>
                      <dd>{formatUsd(totalSavedUsd)}</dd>
                    </div>
                    <div>
                      <dt>Similarity threshold</dt>
                      <dd>
                        {stats.similarity_threshold !== null &&
                        stats.similarity_threshold !== undefined
                          ? stats.similarity_threshold.toFixed(2)
                          : "default"}
                      </dd>
                    </div>
                  </dl>
                </>
              )}

              {detailKey === "guard" && (
                <>
                  <p className={styles.detailLead}>
                    The semantic slot guard prevented {stats.blocked.toLocaleString()} parameter or
                    entity mismatches from serving stale answers.
                  </p>
                  <dl className={styles.detailMetrics}>
                    <div>
                      <dt>Guard status</dt>
                      <dd>{stats.guard === false ? "Off" : "Active"}</dd>
                    </div>
                    <div>
                      <dt>Near-misses blocked</dt>
                      <dd>{stats.blocked.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt>Cache errors</dt>
                      <dd>{stats.cache_errors.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt>Wrong cache hits</dt>
                      <dd>{stats.wrong_cache_hits ?? "n/a"}</dd>
                    </div>
                  </dl>
                </>
              )}

              {detailKey === "latency" && (
                <>
                  <p className={styles.detailLead}>
                    Median response time is {Math.round(stats.p50)} ms; 95th percentile tail is{" "}
                    {Math.round(stats.p95)} ms.
                  </p>
                  <dl className={styles.detailMetrics}>
                    <div>
                      <dt>Median (p50)</dt>
                      <dd>{Math.round(stats.p50)} ms</dd>
                    </div>
                    <div>
                      <dt>Tail (p95)</dt>
                      <dd>{Math.round(stats.p95)} ms</dd>
                    </div>
                    <div>
                      <dt>Samples recorded</dt>
                      <dd>{stats.latencies.length.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt>Runtime mode</dt>
                      <dd>{stats.mode ?? "simulated"}</dd>
                    </div>
                  </dl>
                </>
              )}

              {detailKey === "accuracy" && (
                <>
                  <p className={styles.detailLead}>
                    {stats.accuracy === null
                      ? "Live mode runs without ground-truth labels; enable simulated replay to benchmark accuracy."
                      : `${formatPercent(stats.accuracy, 1)} of evaluated answers matched benchmark ground truth.`}
                  </p>
                  <dl className={styles.detailMetrics}>
                    <div>
                      <dt>Measured accuracy</dt>
                      <dd>
                        {stats.accuracy === null
                          ? "not measured"
                          : formatPercent(stats.accuracy, 1)}
                      </dd>
                    </div>
                    <div>
                      <dt>Wrong cache hits</dt>
                      <dd>{stats.wrong_cache_hits ?? 0}</dd>
                    </div>
                    <div>
                      <dt>Near-misses blocked</dt>
                      <dd>{stats.blocked.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt>Mode</dt>
                      <dd>{stats.mode ?? "simulated"}</dd>
                    </div>
                  </dl>
                </>
              )}
            </div>
          )}
        </GlassCard>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(dialogTree, document.body) : dialogTree;
}
