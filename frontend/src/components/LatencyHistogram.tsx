import { useId, useMemo, useRef, useState } from "react";
import { formatDurationMs } from "../lib/format";
import { useContainerWidth } from "../lib/useContainerWidth";
import { useReducedMotion } from "../lib/useMediaQuery";
import { useMorphNumbers } from "../lib/useMorphValues";
import { ChartEmptyGuide } from "./ChartEmptyGuide";
import styles from "./Charts.module.css";
import { ErrorState } from "./ErrorState";
import { GlassCard } from "./GlassCard";
import { SemanticShape } from "./SemanticShape";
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
const LABELS = [
  "1–3ms",
  "3–10ms",
  "10–30ms",
  "30–100",
  ".1–.3s",
  ".3–1s",
  "1–3s",
  "3–10s",
] as const;
const COMPACT_LABELS = [
  "1–3",
  "3–10",
  "10–30",
  "30–100",
  ".1–.3s",
  ".3–1s",
  "1–3s",
  "3–10s",
] as const;
const HEIGHT = 232;
const PAD = { top: 40, right: 16, bottom: 42, left: 42 };

function bucketIndexForMs(ms: number): number {
  const clamped = Math.max(EDGES[0], Math.min(EDGES[EDGES.length - 1] - 0.001, ms));
  for (let i = 0; i < EDGES.length - 1; i += 1) {
    if (clamped < EDGES[i + 1]) return i;
  }
  return EDGES.length - 2;
}

function markerX(ms: number, leftPad: number, plotW: number): number {
  const minLog = Math.log10(EDGES[0]);
  const maxLog = Math.log10(EDGES[EDGES.length - 1]);
  const clamped = Math.max(EDGES[0], Math.min(EDGES[EDGES.length - 1], ms));
  const ratio = (Math.log10(clamped) - minLog) / (maxLog - minLog);
  return leftPad + ratio * plotW;
}

function barClassForBucket(idx: number): string {
  if (idx <= 2) return styles.barCache;
  if (idx <= 5) return styles.barSmall;
  return styles.barLarge;
}

export function LatencyHistogram({
  latencies,
  p50,
  p95,
  loading = false,
  error,
  onRetry,
}: LatencyHistogramProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const width = useContainerWidth(wrapRef, 520);
  const uid = useId();
  const reducedMotion = useReducedMotion();
  const [focusedBucket, setFocusedBucket] = useState<number | null>(null);
  const [hoveredMarker, setHoveredMarker] = useState<"p50" | "p95" | null>(null);

  const counts = useMemo(() => {
    const arr = new Array<number>(LABELS.length).fill(0);
    for (const ms of latencies) {
      arr[bucketIndexForMs(ms)] += 1;
    }
    return arr;
  }, [latencies]);
  const rawMaxCount = Math.max(1, ...counts);
  const plotW = Math.max(160, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const morphedCounts = useMorphNumbers("latency-hist-morph", counts, reducedMotion, {
    minRelChange: 0.01,
    valueToPxScale: plotH / rawMaxCount,
    minPxChange: 1,
    staggerFactor: 0.055,
  });

  if (loading) {
    return (
      <GlassCard className={styles.chartCard} tint="neutral">
        <Skeleton height="1.25rem" width="12rem" />
        <Skeleton height="13rem" variant="rect" />
      </GlassCard>
    );
  }

  if (error) {
    return (
      <ErrorState
        headingLevel="h3"
        message={error instanceof Error ? error.message : "Could not render latency histogram."}
        onRetry={onRetry}
        title="Latency chart unavailable"
      />
    );
  }

  if (latencies.length === 0) {
    return (
      <GlassCard className={styles.chartCard} tint="neutral">
        <div className={styles.header}>
          <h3 className={styles.title}>Latency distribution</h3>
        </div>
        <ChartEmptyGuide
          description="Log-scale buckets (1 ms to 10 s) fill as requests complete."
          subTitle="No latency samples"
          variant="histogram"
        />
      </GlassCard>
    );
  }

  const maxCount = Math.max(1, ...counts, ...morphedCounts);
  const bucketW = plotW / LABELS.length;
  const gap = Math.min(8, bucketW * 0.2);

  const p50X = markerX(p50, PAD.left, plotW);
  const p95X = markerX(p95, PAD.left, plotW);

  return (
    <GlassCard className={styles.chartCard} tint="neutral">
      <div className={styles.header}>
        <h3 className={styles.title}>Latency distribution</h3>
        <span className={styles.summary} data-testid="latency-histogram-summary">
          p50 {formatDurationMs(p50)} · p95 {formatDurationMs(p95)} ({latencies.length} samples)
        </span>
      </div>

      <div className={styles.wrap} ref={wrapRef}>
        {focusedBucket !== null && (
          <div className={styles.frostedTooltip} role="presentation">
            {LABELS[focusedBucket]}: {counts[focusedBucket]} req
          </div>
        )}
        <svg
          aria-label={`Latency histogram from 1 ms to 10 s. Median p50 is ${String(Math.round(p50))} ms and p95 is ${String(Math.round(p95))} ms.`}
          className={styles.svg}
          role="img"
          viewBox={`0 0 ${String(width)} ${String(HEIGHT)}`}
        >
          <defs>
            <linearGradient id={`${uid}-cache`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--color-tier-cache)" stopOpacity="0.88" />
              <stop offset="100%" stopColor="var(--color-tier-cache)" stopOpacity="0.24" />
            </linearGradient>
            <linearGradient id={`${uid}-mid`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--color-tier-small)" stopOpacity="0.88" />
              <stop offset="100%" stopColor="var(--color-tier-small)" stopOpacity="0.26" />
            </linearGradient>
            <linearGradient id={`${uid}-tail`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--color-tier-large)" stopOpacity="0.88" />
              <stop offset="100%" stopColor="var(--color-tier-large)" stopOpacity="0.26" />
            </linearGradient>
          </defs>

          <text className={styles.axisUnit} x={PAD.left} y={13}>
            Requests
          </text>
          <text className={styles.axisUnit} textAnchor="end" x={PAD.left + plotW} y={HEIGHT - 4}>
            Latency (ms / s · log scale)
          </text>

          {[0, 0.5, 1].map((frac) => {
            const y = PAD.top + plotH * (1 - frac);
            const tickVal = Math.round(maxCount * frac);
            return (
              <g key={frac}>
                <line
                  className={styles.gridLine}
                  x1={PAD.left}
                  x2={PAD.left + plotW}
                  y1={y}
                  y2={y}
                />
                <text className={styles.axisLabel} textAnchor="end" x={PAD.left - 8} y={y + 4}>
                  {tickVal}
                </text>
              </g>
            );
          })}

          {counts.map((count, idx) => {
            const visualCount = Math.max(0, morphedCounts[idx] ?? count);
            const barH = (visualCount / maxCount) * plotH;
            const x = PAD.left + idx * bucketW + gap / 2;
            const w = Math.max(6, bucketW - gap);
            const y = PAD.top + plotH - barH;
            const barGrad =
              idx <= 2 ? `url(#${uid}-cache)` : idx <= 5 ? `url(#${uid}-mid)` : `url(#${uid}-tail)`;
            return (
              <g
                className={styles.donutArcGroup}
                key={LABELS[idx]}
                opacity={focusedBucket !== null && focusedBucket !== idx ? 0.32 : 1}
              >
                <rect
                  aria-label={`${LABELS[idx]}: ${String(count)} requests`}
                  className={[styles.bar, barClassForBucket(idx)].filter(Boolean).join(" ")}
                  fill={barGrad}
                  height={Math.max(2, barH)}
                  onBlur={() => {
                    setFocusedBucket(null);
                  }}
                  onFocus={() => {
                    setFocusedBucket(idx);
                  }}
                  onMouseEnter={() => {
                    setFocusedBucket(idx);
                  }}
                  onMouseLeave={() => {
                    setFocusedBucket(null);
                  }}
                  role="img"
                  rx={4}
                  style={{ fill: barGrad }}
                  tabIndex={0}
                  width={w}
                  x={x}
                  y={barH > 0 ? y : PAD.top + plotH - 2}
                />
                {(bucketW >= 42 || idx % 2 === 1) && (
                  <text
                    className={styles.axisLabel}
                    textAnchor="middle"
                    x={x + w / 2}
                    y={HEIGHT - 18}
                  >
                    {bucketW < 52 ? COMPACT_LABELS[idx] : LABELS[idx]}
                  </text>
                )}
              </g>
            );
          })}

          {Math.round(p50) === Math.round(p95) ? (
            <g>
              <line
                className={styles.markerLineP50}
                x1={p50X}
                x2={p50X}
                y1={PAD.top - 10}
                y2={PAD.top + plotH}
              />
              <text
                className={styles.markerLabelP50}
                textAnchor={p50X > width - 85 ? "end" : "middle"}
                x={p50X}
                y={16}
              >
                p50 / p95 {formatDurationMs(p50)}
              </text>
            </g>
          ) : (
            <>
              <g opacity={hoveredMarker === "p95" ? 0.28 : 1}>
                <line
                  className={styles.markerLineP50}
                  x1={p50X}
                  x2={p50X}
                  y1={PAD.top - 10}
                  y2={PAD.top + plotH}
                />
                <text
                  className={styles.markerLabelP50}
                  textAnchor={Math.abs(p95X - p50X) < 72 ? "end" : "middle"}
                  x={Math.abs(p95X - p50X) < 72 ? p50X - 4 : p50X}
                  y={16}
                >
                  p50 {formatDurationMs(p50)}
                </text>
              </g>

              <g opacity={hoveredMarker === "p50" ? 0.28 : 1}>
                <line
                  className={styles.markerLineP95}
                  x1={p95X}
                  x2={p95X}
                  y1={PAD.top - 10}
                  y2={PAD.top + plotH}
                />
                <text
                  className={styles.markerLabelP95}
                  textAnchor={
                    p95X > width - 88 ? "end" : Math.abs(p95X - p50X) < 72 ? "start" : "middle"
                  }
                  x={Math.abs(p95X - p50X) < 72 && p95X <= width - 88 ? p95X + 4 : p95X}
                  y={28}
                >
                  p95 {formatDurationMs(p95)}
                </text>
              </g>
            </>
          )}
        </svg>
      </div>

      <div aria-label="Percentile marker legend" className={styles.legend} role="group">
        <button
          className={[styles.legendBtn, hoveredMarker === "p50" ? styles.legendBtnActive : ""]
            .filter(Boolean)
            .join(" ")}
          onBlur={() => {
            setHoveredMarker(null);
          }}
          onFocus={() => {
            setHoveredMarker("p50");
          }}
          onMouseEnter={() => {
            setHoveredMarker("p50");
          }}
          onMouseLeave={() => {
            setHoveredMarker(null);
          }}
          type="button"
        >
          <span style={{ color: "var(--color-tier-cache)", display: "inline-flex" }}>
            <SemanticShape kind="cache" size={12} />
          </span>
          <span>p50 ({formatDurationMs(p50)})</span>
        </button>
        <button
          className={[styles.legendBtn, hoveredMarker === "p95" ? styles.legendBtnActive : ""]
            .filter(Boolean)
            .join(" ")}
          onBlur={() => {
            setHoveredMarker(null);
          }}
          onFocus={() => {
            setHoveredMarker("p95");
          }}
          onMouseEnter={() => {
            setHoveredMarker("p95");
          }}
          onMouseLeave={() => {
            setHoveredMarker(null);
          }}
          type="button"
        >
          <span style={{ color: "var(--color-text-muted)", display: "inline-flex" }}>
            <SemanticShape kind="guard" size={12} />
          </span>
          <span>p95 ({formatDurationMs(p95)})</span>
        </button>
      </div>

      {focusedBucket !== null && (
        <div aria-live="polite" className={styles.readout}>
          Bucket {LABELS[focusedBucket]}: {counts[focusedBucket]} requests
        </div>
      )}

      <div className="srOnly">
        <table>
          <caption>Latency histogram buckets</caption>
          <thead>
            <tr>
              <th>Bucket</th>
              <th>Count</th>
            </tr>
          </thead>
          <tbody>
            {LABELS.map((label, idx) => (
              <tr key={label}>
                <td>{label}</td>
                <td>{counts[idx]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </GlassCard>
  );
}
