import { type KeyboardEvent, useRef, useState } from "react";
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

type LatencyTier = "cache" | "small" | "large";

const EDGES = [1, 3, 10, 30, 100, 300, 1000, 3000, 10000] as const;
const AXIS_BOUNDARY_TICKS = [
  { boundaryIndex: 0, label: "1ms" },
  { boundaryIndex: 2, label: "10ms" },
  { boundaryIndex: 4, label: "100ms" },
  { boundaryIndex: 6, label: "1s" },
  { boundaryIndex: 8, label: "10s" },
] as const;
const CHART_HEIGHT = 248;
const PAD = { top: 56, right: 16, bottom: 32, left: 20 };

const TIER_FILTERS: Array<{ key: LatencyTier; label: string; dotClass: string }> = [
  { key: "cache", label: "Cache (≤30ms)", dotClass: styles.dotCache },
  { key: "small", label: "Small (30ms–3s)", dotClass: styles.dotSmall },
  { key: "large", label: "Large (≥3s)", dotClass: styles.dotLarge },
];

function formatEdge(ms: number): string {
  return ms >= 1000 ? `${String(ms / 1000)}s` : `${String(ms)}ms`;
}

function bucketIndexFor(ms: number): number {
  for (let i = 0; i < EDGES.length - 1; i++) {
    if (ms < EDGES[i + 1]) return i;
  }
  return EDGES.length - 2;
}

function tierForBucket(index: number): LatencyTier {
  if (EDGES[index + 1] <= 30) return "cache";
  if (EDGES[index] >= 3000) return "large";
  return "small";
}

function tierLabel(tier: LatencyTier): string {
  if (tier === "cache") return "Cache speed";
  if (tier === "large") return "Large model band";
  return "Small model band";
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
  const tier = tierForBucket(index);
  if (tier === "cache") return styles.barCache;
  if (tier === "large") return styles.barLarge;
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
  const [activeBucket, setActiveBucket] = useState<number | null>(null);
  const [highlightTier, setHighlightTier] = useState<LatencyTier | null>(null);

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
          title="Latency chart unavailable"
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
          description="Latency buckets (1 ms–10 s) fill as requests complete."
          headingLevel="h3"
          title="No latency data"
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
  const pClose = Math.abs(p95X - p50X) < 88;
  const p95Anchor = p95X > width - 85 ? "end" : pClose ? "start" : "middle";
  const p50Anchor = p50X < PAD.left + 36 ? "start" : pClose ? "end" : "middle";
  const p50LabelY = pClose ? 27 : 13;
  const p95LabelY = 13;

  const firstPopulated = counts.findIndex((c) => c > 0);

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const current = activeBucket ?? (firstPopulated >= 0 ? firstPopulated : 0);
    if (event.key === "ArrowRight") {
      event.preventDefault();
      setActiveBucket(Math.min(bucketCount - 1, current + 1));
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      setActiveBucket(Math.max(0, current - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveBucket(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveBucket(bucketCount - 1);
    } else if (event.key === "Escape") {
      setActiveBucket(null);
    }
  };

  const activeCount = activeBucket !== null ? counts[activeBucket] : 0;
  const activeSharePct =
    activeBucket !== null ? Math.round((activeCount / latencies.length) * 100) : 0;
  const activeLabel =
    activeBucket !== null
      ? `${formatEdge(EDGES[activeBucket])}–${formatEdge(EDGES[activeBucket + 1])}`
      : "";
  const activeCenterPct =
    activeBucket !== null
      ? Math.max(20, Math.min(80, ((PAD.left + (activeBucket + 0.5) * bucketW) / width) * 100))
      : 50;

  const summary = `Latency histogram over ${String(latencies.length)} samples from 1 ms to 10 s: p50 ${String(Math.round(p50))} ms, p95 ${String(Math.round(p95))} ms. Use left and right arrow keys to inspect buckets.`;

  return (
    <GlassCard className={styles.card}>
      <div className={styles.header}>
        <h3 className={styles.title}>Latency distribution</h3>
        <span className={styles.subtitle}>
          last {latencies.length} requests · log scale (1ms–10s)
        </span>
      </div>

      <div aria-label="Latency band legend" className={styles.legendInline} role="group">
        {TIER_FILTERS.map((item) => {
          const isSelected = highlightTier === item.key;
          const isDimmed = highlightTier !== null && highlightTier !== item.key;
          return (
            <button
              aria-pressed={isSelected}
              className={[
                styles.legendPill,
                isSelected ? styles.legendPillActive : "",
                isDimmed ? styles.legendPillDim : "",
              ]
                .filter(Boolean)
                .join(" ")}
              data-dimmed={isDimmed ? "true" : "false"}
              key={item.key}
              onBlur={() => {
                setHighlightTier(null);
              }}
              onClick={() => {
                setHighlightTier((prev) => (prev === item.key ? null : item.key));
              }}
              onFocus={() => {
                setHighlightTier(item.key);
              }}
              onMouseEnter={() => {
                setHighlightTier(item.key);
              }}
              onMouseLeave={() => {
                setHighlightTier(null);
              }}
              type="button"
            >
              <span aria-hidden="true" className={`${styles.dot} ${item.dotClass}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className={styles.chartWrap} ref={containerRef}>
        <svg
          aria-label={summary}
          className={`${styles.svg} ${styles.svgInteractive}`}
          onBlur={() => {
            setActiveBucket(null);
          }}
          onFocus={() => {
            setActiveBucket((prev) => prev ?? (firstPopulated >= 0 ? firstPopulated : 0));
          }}
          onKeyDown={handleKeyDown}
          onMouseLeave={() => {
            setActiveBucket(null);
          }}
          role="img"
          tabIndex={0}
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
            const bucketTier = tierForBucket(i);
            const isDimmed =
              (highlightTier !== null && highlightTier !== bucketTier) ||
              (activeBucket !== null && activeBucket !== i);
            const isFocusedBar = activeBucket === i;

            return (
              <g
                className={isDimmed ? `${styles.barGroup} ${styles.barGroupDim}` : styles.barGroup}
                data-dimmed={isDimmed ? "true" : "false"}
                key={label}
                onMouseEnter={() => {
                  setActiveBucket(i);
                }}
              >
                <rect
                  fill="transparent"
                  height={plotH + 16}
                  width={bucketW}
                  x={PAD.left + i * bucketW}
                  y={PAD.top - 8}
                />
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
                    {isFocusedBar && (
                      <rect
                        className={styles.barHighlightOutline}
                        height={barH}
                        rx={4}
                        width={w}
                        x={x}
                        y={y}
                      />
                    )}
                    <text className={styles.barCount} textAnchor="middle" x={x + w / 2} y={y - 6}>
                      {count}
                    </text>
                  </>
                )}
              </g>
            );
          })}

          {AXIS_BOUNDARY_TICKS.map((tick) => {
            const tickX = PAD.left + tick.boundaryIndex * bucketW;
            const anchor =
              tick.boundaryIndex === 0
                ? "start"
                : tick.boundaryIndex === bucketCount
                  ? "end"
                  : "middle";
            return (
              <g key={tick.label}>
                <line
                  className={styles.gridLine}
                  x1={tickX}
                  x2={tickX}
                  y1={PAD.top + plotH}
                  y2={PAD.top + plotH + 4}
                />
                <text
                  className={styles.axisLabel}
                  textAnchor={anchor}
                  x={tickX}
                  y={CHART_HEIGHT - 8}
                >
                  {tick.label}
                </text>
              </g>
            );
          })}

          <g data-testid="latency-p50-marker">
            <line
              className={styles.markerP50}
              x1={p50X}
              x2={p50X}
              y1={p50LabelY + 5}
              y2={PAD.top + plotH}
            />
            <text className={styles.markerLabelP50} textAnchor={p50Anchor} x={p50X} y={p50LabelY}>
              p50 {Math.round(p50)}ms
            </text>
          </g>

          <g data-testid="latency-p95-marker">
            <line
              className={styles.markerP95}
              x1={p95X}
              x2={p95X}
              y1={p95LabelY + 5}
              y2={PAD.top + plotH}
            />
            <text className={styles.markerLabelP95} textAnchor={p95Anchor} x={p95X} y={p95LabelY}>
              p95 {Math.round(p95)}ms
            </text>
          </g>
        </svg>

        {activeBucket !== null && (
          <div
            className={styles.glassTooltip}
            data-testid="latency-chart-tooltip"
            role="status"
            style={{
              left: `${String(activeCenterPct)}%`,
              transform: "translateX(-50%)",
            }}
          >
            <div className={styles.tooltipTitle}>{activeLabel}</div>
            <div className={styles.tooltipRow}>
              <span>Band</span>
              <span className={styles.tooltipVal}>{tierLabel(tierForBucket(activeBucket))}</span>
            </div>
            <div className={styles.tooltipRow}>
              <span>Requests</span>
              <span className={styles.tooltipVal}>
                {activeCount} ({activeSharePct}%)
              </span>
            </div>
          </div>
        )}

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
