import { useRef } from "react";
import { useContainerWidth } from "../lib/useContainerWidth";
import styles from "./Charts.module.css";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { GlassCard } from "./GlassCard";
import { Skeleton } from "./Skeleton";

export interface LatencyHistogramProps {
  latencies: number[];
  p50: number;
  p95: number;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
}

const EDGES = [1, 3, 10, 30, 100, 300, 1000, 3000, 10000] as const;
const COMPACT_LABELS = [
  "1–3",
  "3–10",
  "10–30",
  "30–100",
  "100–300",
  ".3–1s",
  "1–3s",
  "3–10s",
] as const;
const CHART_HEIGHT = 238;
const PAD = { top: 46, right: 16, bottom: 30, left: 20 };

function formatEdge(ms: number): string {
  return ms >= 1000 ? `${String(ms / 1000)}s` : `${String(ms)}ms`;
}

function bucketIndexFor(ms: number): number {
  for (let i = 0; i < EDGES.length - 1; i++) {
    if (ms < EDGES[i + 1]) return i;
  }
  return EDGES.length - 2;
}

function msToBucketX(ms: number, plotLeft: number, bucketWidth: number): number {
  const clamped = Math.max(EDGES[0], Math.min(EDGES[EDGES.length - 1], ms));
  const idx = bucketIndexFor(clamped);
  const lo = Math.log10(EDGES[idx]);
  const hi = Math.log10(EDGES[idx + 1]);
  const frac = hi > lo ? (Math.log10(clamped) - lo) / (hi - lo) : 0;
  return plotLeft + (idx + Math.max(0, Math.min(1, frac))) * bucketWidth;
}

function barClassForBucket(index: number): string {
  if (EDGES[index + 1] <= 30) return styles.barCache;
  if (EDGES[index] >= 3000) return styles.barLarge;
  return styles.barSmall;
}

export function LatencyHistogram({
  latencies,
  p50,
  p95,
  loading = false,
  error,
  onRetry,
}: LatencyHistogramProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const measuredWidth = useContainerWidth(containerRef, 560);

  if (loading && latencies.length === 0) {
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Latency distribution</h3>
        </div>
        <Skeleton height="13.5rem" variant="rect" />
      </GlassCard>
    );
  }

  if (error && latencies.length === 0) {
    const message = error instanceof Error ? error.message : "Failed to load latency histogram.";
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Latency distribution</h3>
        </div>
        <ErrorState
          headingLevel="h3"
          message={message}
          onRetry={onRetry}
          title="Latency histogram unavailable"
        />
      </GlassCard>
    );
  }

  if (latencies.length === 0) {
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Latency distribution</h3>
        </div>
        <EmptyState
          description="Log-scale latency buckets (1 ms to 10 s) will populate once requests complete."
          headingLevel="h3"
          title="No latency samples yet"
        />
      </GlassCard>
    );
  }

  const bucketCount = EDGES.length - 1;
  const counts = new Array<number>(bucketCount).fill(0);
  for (const v of latencies) {
    counts[bucketIndexFor(v)] += 1;
  }

  const maxCount = Math.max(1, ...counts);
  const width = Math.max(220, measuredWidth);
  const plotW = Math.max(80, width - PAD.left - PAD.right);
  const plotH = CHART_HEIGHT - PAD.top - PAD.bottom;
  const bucketW = plotW / bucketCount;
  const barGap = Math.max(4, Math.min(10, bucketW * 0.16));

  const p50X = msToBucketX(p50, PAD.left, bucketW);
  const p95X = msToBucketX(p95, PAD.left, bucketW);
  const p95Anchor = p95X > width - 85 ? "end" : Math.abs(p95X - p50X) < 64 ? "start" : "middle";
  const p50Anchor = p50X < PAD.left + 32 ? "start" : Math.abs(p95X - p50X) < 64 ? "end" : "middle";

  const summary = `Latency histogram over ${String(latencies.length)} samples from 1 ms to 10 s: p50 ${String(Math.round(p50))} ms, p95 ${String(Math.round(p95))} ms.`;

  return (
    <GlassCard className={styles.card}>
      <div className={styles.header}>
        <h3 className={styles.title}>Latency distribution</h3>
        <span className={styles.subtitle}>
          last {latencies.length} requests · log scale (1ms–10s)
        </span>
      </div>

      <div className={styles.chartWrap} ref={containerRef}>
        <svg
          aria-label={summary}
          className={styles.svg}
          role="img"
          viewBox={`0 0 ${String(width)} ${String(CHART_HEIGHT)}`}
        >
          <line
            className={styles.gridLine}
            x1={PAD.left}
            x2={width - PAD.right}
            y1={PAD.top + plotH}
            y2={PAD.top + plotH}
          />

          {counts.map((count, i) => {
            const barH = (count / maxCount) * plotH;
            const x = PAD.left + i * bucketW + barGap / 2;
            const y = PAD.top + plotH - barH;
            const w = Math.max(4, bucketW - barGap);
            const label = `${formatEdge(EDGES[i])}–${formatEdge(EDGES[i + 1])}`;
            const axisText =
              width < 380 && i % 2 === 1 ? "" : width < 560 ? COMPACT_LABELS[i] : label;

            return (
              <g key={label}>
                {count > 0 && (
                  <>
                    <rect
                      className={`${barClassForBucket(i)} ${styles.growBar}`}
                      height={barH}
                      rx={4}
                      style={{ animationDelay: `${String(i * 35)}ms` }}
                      width={w}
                      x={x}
                      y={y}
                    />
                    <text className={styles.barCount} textAnchor="middle" x={x + w / 2} y={y - 6}>
                      {count}
                    </text>
                  </>
                )}
                <text
                  className={styles.axisLabel}
                  textAnchor="middle"
                  x={PAD.left + (i + 0.5) * bucketW}
                  y={CHART_HEIGHT - 8}
                >
                  {axisText}
                </text>
              </g>
            );
          })}

          <g data-testid="latency-p50-marker">
            <line className={styles.markerP50} x1={p50X} x2={p50X} y1={22} y2={PAD.top + plotH} />
            <text className={styles.markerLabelP50} textAnchor={p50Anchor} x={p50X} y={14}>
              p50 {Math.round(p50)}ms
            </text>
          </g>

          <g data-testid="latency-p95-marker">
            <line className={styles.markerP95} x1={p95X} x2={p95X} y1={22} y2={PAD.top + plotH} />
            <text className={styles.markerLabelP95} textAnchor={p95Anchor} x={p95X} y={14}>
              p95 {Math.round(p95)}ms
            </text>
          </g>
        </svg>

        <table className={styles.srOnly}>
          <caption>Log-scale latency distribution buckets</caption>
          <thead>
            <tr>
              <th scope="col">Bucket</th>
              <th scope="col">Requests</th>
            </tr>
          </thead>
          <tbody>
            {counts.map((count, i) => (
              <tr key={i}>
                <td>
                  {formatEdge(EDGES[i])}–{formatEdge(EDGES[i + 1])}
                </td>
                <td>{count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </GlassCard>
  );
}
