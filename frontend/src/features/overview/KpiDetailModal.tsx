import { useId } from "react";
import { Badge } from "../../components/Badge";
import { BottomSheet } from "../../components/BottomSheet";
import { Button } from "../../components/Button";
import { formatDurationMs, formatPercent, formatUsd } from "../../lib/format";
import type { StatsPopulatedResponse } from "../../lib/types";
import styles from "./KpiDetailModal.module.css";

export type KpiDetailKey = "requests" | "hit_rate" | "blocked" | "latency" | "accuracy";

export interface KpiDetailModalProps {
  activeKey: KpiDetailKey | null;
  stats: StatsPopulatedResponse | null;
  restoreFocusEl: HTMLElement | null;
  sourceRect?: DOMRect | null;
  transitionMode?: "view-transition" | "transform" | "instant";
  onClose: () => void;
}

export function KpiDetailModal({
  activeKey,
  stats,
  restoreFocusEl,
  sourceRect = null,
  transitionMode = "transform",
  onClose,
}: KpiDetailModalProps) {
  const titleId = useId();

  const content = (() => {
    if (!activeKey || !stats) return null;
    switch (activeKey) {
      case "requests":
        return {
          tint: "violet" as const,
          title: "Routed Requests",
          badge: "Traffic split",
          hero: stats.n.toLocaleString(),
          rows: Object.entries(stats.split).map(([k, v]) => ({
            label: `${k} tier`,
            value: `${v.toLocaleString()} (${formatPercent(v / Math.max(1, stats.n))})`,
          })),
          note: "Semantic cache intercepts repeat meaning before touching model endpoints.",
        };
      case "hit_rate":
        return {
          tint: "teal" as const,
          title: "Semantic Cache Hit Rate",
          badge: "Cache efficiency",
          hero: formatPercent(stats.hit_rate),
          rows: [
            { label: "Cache hits", value: (stats.split.cache ?? 0).toLocaleString() },
            { label: "Gateway spend", value: formatUsd(stats.cost) },
            { label: "Baseline estimate", value: formatUsd(stats.baseline) },
          ],
          note: "Every hit skips downstream LLM generation while maintaining embedding similarity checks.",
        };
      case "blocked":
        return {
          tint: "violet" as const,
          title: "Slot Guard Detections",
          badge: stats.guard ? "Guard active" : "Guard disabled",
          hero: stats.blocked.toLocaleString(),
          rows: [
            { label: "Near-misses blocked", value: stats.blocked.toLocaleString() },
            { label: "Cache errors", value: stats.cache_errors.toLocaleString() },
          ],
          note: "Slot guard rejects semantically close queries whose numbers, entities, or negations differ.",
        };
      case "latency":
        return {
          tint: "indigo" as const,
          title: "Response Latency",
          badge: `${stats.latencies.length.toLocaleString()} samples`,
          hero: `${formatDurationMs(stats.p50)} / ${formatDurationMs(stats.p95)}`,
          rows: [
            { label: "Median (p50)", value: formatDurationMs(stats.p50) },
            { label: "95th percentile (p95)", value: formatDurationMs(stats.p95) },
          ],
          note: "p50 stays in the single-digit ms range when traffic hits the in-memory semantic cache.",
        };
      case "accuracy":
        return {
          tint: "teal" as const,
          title: "Evaluated Accuracy",
          badge: stats.accuracy === null ? "Live mode" : "Evaluated benchmark",
          hero: stats.accuracy === null ? "Not measured" : formatPercent(stats.accuracy, 1),
          rows: [
            {
              label: "Wrong cache hits",
              value: stats.wrong_cache_hits === null ? "N/A" : String(stats.wrong_cache_hits),
            },
            { label: "Cache errors", value: String(stats.cache_errors) },
          ],
          note:
            stats.accuracy === null
              ? "Live requests do not include ground-truth gold answers, so accuracy is marked unmeasured."
              : "Computed against gold labels from replayed evaluation sets.",
        };
    }
  })();

  return (
    <BottomSheet
      ariaLabelledBy={titleId}
      backdropTestId="kpi-detail-backdrop"
      desktopVariant="modal"
      initialSnap="half"
      onClose={onClose}
      open={content !== null}
      restoreFocusEl={restoreFocusEl}
      sourceRect={sourceRect}
      testId="kpi-detail-modal"
      tint={content?.tint ?? "violet"}
      transitionMode={transitionMode}
    >
      {content && (
        <div className={styles.sheetContent}>
          <div className={styles.header}>
            <div>
              <Badge tone="small">{content.badge}</Badge>
              <h2 className={styles.title} id={titleId} style={{ marginTop: "var(--space-2)" }}>
                {content.title}
              </h2>
            </div>
            <Button aria-label="Close KPI detail" onClick={onClose} variant="ghost">
              Close
            </Button>
          </div>

          <span className={styles.metricHero}>{content.hero}</span>

          <ul className={styles.detailList}>
            {content.rows.map((row) => (
              <li className={styles.detailRow} key={row.label}>
                <span className={styles.detailKey}>{row.label}</span>
                <span className={styles.detailVal}>{row.value}</span>
              </li>
            ))}
          </ul>

          <p className={styles.note}>{content.note}</p>
        </div>
      )}
    </BottomSheet>
  );
}
