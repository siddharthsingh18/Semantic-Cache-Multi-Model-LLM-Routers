import { type KeyboardEvent, type MouseEvent, useEffect, useId, useRef, useState } from "react";
import { formatUsd } from "../lib/format";
import { useContainerWidth } from "../lib/useContainerWidth";
import { useDocumentVisible } from "../lib/useDocumentVisible";
import { useInViewport } from "../lib/useInViewport";
import { useReducedMotion } from "../lib/useReducedMotion";
import styles from "./Charts.module.css";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { GlassCard } from "./GlassCard";
import { Skeleton } from "./Skeleton";

export interface CostChartProps {
  cumCost: number[];
  cumBase: number[];
  baselineEstimated?: boolean;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
}

export type CostSeriesKey = "gateway" | "baseline";

const CHART_HEIGHT = 230;
const PAD = { top: 20, right: 16, bottom: 28, left: 56 };

function buildPolylinePath(
  values: number[],
  xFor: (index: number) => number,
  yFor: (value: number) => number,
): string {
  return values
    .map((val, i) => `${i === 0 ? "M" : "L"}${xFor(i).toFixed(1)},${yFor(val).toFixed(1)}`)
    .join(" ");
}

export function CostChart({
  cumCost,
  cumBase,
  baselineEstimated = false,
  loading = false,
  error,
  onRetry,
}: CostChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const measuredWidth = useContainerWidth(containerRef, 560);
  const isInViewport = useInViewport(containerRef);
  const isDocVisible = useDocumentVisible();
  const reducedMotion = useReducedMotion();

  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [highlightSeries, setHighlightSeries] = useState<CostSeriesKey | null>(null);
  const [arrivalPulseKey, setArrivalPulseKey] = useState(0);

  const areaGradId = useId();
  const gatewayStrokeId = useId();
  const baseStrokeId = useId();
  const glowFilterId = useId();

  const len = Math.min(cumCost.length, cumBase.length);
  const latestCost = len > 0 ? cumCost[len - 1] : 0;
  const latestBase = len > 0 ? cumBase[len - 1] : 0;
  const dataSignature = `${String(len)}:${latestCost.toFixed(6)}:${latestBase.toFixed(6)}`;
  const prevSigRef = useRef<string | null>(null);

  useEffect(() => {
    if (len === 0) {
      prevSigRef.current = null;
      return;
    }
    if (prevSigRef.current !== null && prevSigRef.current !== dataSignature) {
      setArrivalPulseKey((prev) => prev + 1);
    }
    prevSigRef.current = dataSignature;
  }, [dataSignature, len]);

  if (loading && len === 0) {
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Cumulative spend</h3>
        </div>
        <Skeleton height="14rem" variant="rect" />
      </GlassCard>
    );
  }

  if (error && len === 0) {
    const message = error instanceof Error ? error.message : "Failed to load spend series.";
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Cumulative spend</h3>
        </div>
        <ErrorState
          headingLevel="h3"
          message={message}
          onRetry={onRetry}
          title="Spend chart unavailable"
        />
      </GlassCard>
    );
  }

  if (len === 0) {
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Cumulative spend</h3>
        </div>
        <EmptyState
          description="Traffic will plot gateway cost against the large-model baseline."
          headingLevel="h3"
          title="No spend data"
        />
      </GlassCard>
    );
  }

  const width = Math.max(220, measuredWidth);
  const plotW = Math.max(40, width - PAD.left - PAD.right);
  const plotH = CHART_HEIGHT - PAD.top - PAD.bottom;

  const costSeries = cumCost.slice(0, len);
  const baseSeries = cumBase.slice(0, len);
  const maxVal = Math.max(1e-9, ...costSeries, ...baseSeries);

  const xFor = (i: number) =>
    len === 1 ? PAD.left + plotW / 2 : PAD.left + (i / (len - 1)) * plotW;
  const yFor = (val: number) => PAD.top + plotH - (val / maxVal) * plotH;

  const gatewayPath = buildPolylinePath(costSeries, xFor, yFor);
  const basePath = buildPolylinePath(baseSeries, xFor, yFor);
  const areaPath =
    len === 1
      ? `${gatewayPath} L${xFor(0).toFixed(1)},${(PAD.top + plotH).toFixed(1)} Z`
      : `${gatewayPath} L${xFor(len - 1).toFixed(1)},${(PAD.top + plotH).toFixed(1)} L${xFor(0).toFixed(1)},${(PAD.top + plotH).toFixed(1)} Z`;

  const displayIdx = activeIndex !== null ? Math.min(activeIndex, len - 1) : len - 1;
  const activeCost = costSeries[displayIdx];
  const activeBase = baseSeries[displayIdx];
  const activeSaved = Math.max(0, activeBase - activeCost);

  const headX = xFor(len - 1);
  const headY = yFor(costSeries[len - 1]);
  const animPaused = !isInViewport || !isDocVisible;

  const gatewayDimmed = highlightSeries !== null && highlightSeries !== "gateway";
  const baseDimmed = highlightSeries !== null && highlightSeries !== "baseline";

  const handleMouseMove = (event: MouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * width;
    const ratio = Math.max(0, Math.min(1, (svgX - PAD.left) / plotW));
    const idx = len === 1 ? 0 : Math.round(ratio * (len - 1));
    setActiveIndex(idx);
  };

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const current = activeIndex ?? len - 1;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      setActiveIndex(Math.min(len - 1, current + 1));
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      setActiveIndex(Math.max(0, current - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(len - 1);
    } else if (event.key === "Escape") {
      setActiveIndex(null);
    }
  };

  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const summaryLabel = `Cumulative spend chart: gateway ${formatUsd(costSeries[len - 1])} versus always-large ${formatUsd(baseSeries[len - 1])}. Use left and right arrow keys to inspect samples.`;

  const activeXPct = Math.max(18, Math.min(82, (xFor(displayIdx) / width) * 100));

  return (
    <GlassCard className={styles.card}>
      <div className={styles.header}>
        <h3 className={styles.title}>Cumulative spend</h3>
        <span className={styles.subtitle}>
          gateway vs always-large{baselineEstimated ? " (est.)" : ""}
        </span>
      </div>

      <div aria-live="polite" className={styles.readout} data-testid="cost-chart-readout">
        <div className={styles.legendInline} role="group" aria-label="Spend series legend">
          <button
            aria-pressed={highlightSeries === "gateway"}
            className={[
              styles.legendPill,
              highlightSeries === "gateway" ? styles.legendPillActive : "",
              gatewayDimmed ? styles.legendPillDim : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onBlur={() => {
              setHighlightSeries(null);
            }}
            onClick={() => {
              setHighlightSeries((prev) => (prev === "gateway" ? null : "gateway"));
            }}
            onFocus={() => {
              setHighlightSeries("gateway");
            }}
            onMouseEnter={() => {
              setHighlightSeries("gateway");
            }}
            onMouseLeave={() => {
              setHighlightSeries(null);
            }}
            type="button"
          >
            <span aria-hidden="true" className={`${styles.dot} ${styles.dotCache}`} />
            <span>Gateway {formatUsd(activeCost)}</span>
          </button>

          <button
            aria-pressed={highlightSeries === "baseline"}
            className={[
              styles.legendPill,
              highlightSeries === "baseline" ? styles.legendPillActive : "",
              baseDimmed ? styles.legendPillDim : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onBlur={() => {
              setHighlightSeries(null);
            }}
            onClick={() => {
              setHighlightSeries((prev) => (prev === "baseline" ? null : "baseline"));
            }}
            onFocus={() => {
              setHighlightSeries("baseline");
            }}
            onMouseEnter={() => {
              setHighlightSeries("baseline");
            }}
            onMouseLeave={() => {
              setHighlightSeries(null);
            }}
            type="button"
          >
            <span aria-hidden="true" className={`${styles.dot} ${styles.dotBase}`} />
            <span>Always-large {formatUsd(activeBase)}</span>
          </button>
        </div>

        <span className={styles.readoutItem}>Saved {formatUsd(activeSaved)}</span>
      </div>

      <div className={styles.chartWrap} ref={containerRef}>
        <svg
          aria-label={summaryLabel}
          className={`${styles.svg} ${styles.svgInteractive}`}
          onBlur={() => {
            setActiveIndex(null);
          }}
          onFocus={() => {
            setActiveIndex((prev) => prev ?? len - 1);
          }}
          onKeyDown={handleKeyDown}
          onMouseLeave={() => {
            setActiveIndex(null);
          }}
          onMouseMove={handleMouseMove}
          role="img"
          tabIndex={0}
          viewBox={`0 0 ${String(width)} ${String(CHART_HEIGHT)}`}
        >
          <defs>
            <linearGradient id={areaGradId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--color-tier-cache)" stopOpacity={0.28} />
              <stop offset="55%" stopColor="var(--color-accent-primary)" stopOpacity={0.12} />
              <stop offset="100%" stopColor="var(--color-bg-canvas)" stopOpacity={0} />
            </linearGradient>

            <linearGradient id={gatewayStrokeId} x1="0%" x2="100%" y1="0%" y2="0%">
              <stop offset="0%" stopColor="var(--color-accent-primary)" />
              <stop offset="50%" stopColor="var(--color-accent-teal)" />
              <stop offset="100%" stopColor="var(--color-tier-cache)" />
            </linearGradient>

            <linearGradient id={baseStrokeId} x1="0%" x2="100%" y1="0%" y2="0%">
              <stop offset="0%" stopColor="var(--color-tier-small)" stopOpacity={0.72} />
              <stop offset="100%" stopColor="var(--color-tier-large)" stopOpacity={0.9} />
            </linearGradient>

            <filter height="160%" id={glowFilterId} width="120%" x="-10%" y="-30%">
              <feGaussianBlur stdDeviation="3.5" />
            </filter>
          </defs>

          {yTicks.map((t) => {
            const y = PAD.top + plotH - t * plotH;
            return (
              <g key={t}>
                <line
                  className={styles.gridLine}
                  x1={PAD.left}
                  x2={width - PAD.right}
                  y1={y}
                  y2={y}
                />
                <text
                  className={styles.axisLabel}
                  dominantBaseline="middle"
                  textAnchor="end"
                  x={PAD.left - 8}
                  y={y}
                >
                  {formatUsd(maxVal * t)}
                </text>
              </g>
            );
          })}

          <g
            className={
              baseDimmed ? `${styles.seriesGroup} ${styles.seriesDim}` : styles.seriesGroup
            }
          >
            <path className={styles.baseGlow} d={basePath} filter={`url(#${glowFilterId})`} />
            <path
              className={`${styles.baseLine} ${styles.drawPath}`}
              d={basePath}
              pathLength={1000}
              stroke={`url(#${baseStrokeId})`}
            />
          </g>

          <g
            className={
              gatewayDimmed ? `${styles.seriesGroup} ${styles.seriesDim}` : styles.seriesGroup
            }
          >
            <path d={areaPath} fill={`url(#${areaGradId})`} />
            <path
              className={styles.gatewayGlow}
              d={gatewayPath}
              filter={`url(#${glowFilterId})`}
              stroke={`url(#${gatewayStrokeId})`}
            />
            <path
              className={`${styles.gatewayLine} ${styles.drawPath}`}
              d={gatewayPath}
              pathLength={1000}
              stroke={`url(#${gatewayStrokeId})`}
            />

            <g
              data-arrival-pulse={String(arrivalPulseKey)}
              data-paused={animPaused ? "true" : "false"}
              data-testid="cost-live-head"
            >
              <circle
                className={
                  animPaused ? `${styles.headDotHalo} ${styles.pausedAnim}` : styles.headDotHalo
                }
                cx={headX}
                cy={headY}
                r={7}
              />
              {!reducedMotion && !animPaused && arrivalPulseKey > 0 && (
                <circle
                  className={styles.headArrivalRing}
                  cx={headX}
                  cy={headY}
                  data-testid="cost-live-head-pulse"
                  key={arrivalPulseKey}
                  r={6}
                />
              )}
              <circle
                className={styles.headDotCore}
                cx={headX}
                cy={headY}
                data-testid="cost-live-head-dot"
                r={4}
              />
            </g>
          </g>

          <text className={styles.axisLabel} x={PAD.left} y={CHART_HEIGHT - 8}>
            Start
          </text>
          <text
            className={styles.axisLabel}
            textAnchor="end"
            x={width - PAD.right}
            y={CHART_HEIGHT - 8}
          >
            Latest
          </text>

          {activeIndex !== null && (
            <g data-testid="cost-crosshair">
              <line
                className={styles.crosshairLine}
                x1={xFor(displayIdx)}
                x2={xFor(displayIdx)}
                y1={PAD.top}
                y2={PAD.top + plotH}
              />
              <circle
                className={styles.pointBase}
                cx={xFor(displayIdx)}
                cy={yFor(activeBase)}
                r={4.5}
              />
              <circle
                className={styles.pointCache}
                cx={xFor(displayIdx)}
                cy={yFor(activeCost)}
                r={5}
              />
            </g>
          )}
        </svg>

        {activeIndex !== null && (
          <div
            className={styles.glassTooltip}
            data-testid="cost-chart-tooltip"
            role="status"
            style={{
              left: `${String(activeXPct)}%`,
              transform: "translateX(-50%)",
            }}
          >
            <div className={styles.tooltipTitle}>
              Sample {displayIdx + 1} / {len}
            </div>
            <div className={styles.tooltipRow}>
              <span>Gateway</span>
              <span className={styles.tooltipVal}>{formatUsd(activeCost)}</span>
            </div>
            <div className={styles.tooltipRow}>
              <span>Always-large</span>
              <span className={styles.tooltipVal}>{formatUsd(activeBase)}</span>
            </div>
            <div className={styles.tooltipRow}>
              <span>Saved</span>
              <span className={styles.tooltipVal}>{formatUsd(activeSaved)}</span>
            </div>
          </div>
        )}

        <table className={styles.srOnly}>
          <caption>Cumulative gateway spend versus always-large baseline</caption>
          <thead>
            <tr>
              <th scope="col">Sample</th>
              <th scope="col">Gateway spend</th>
              <th scope="col">Always-large baseline</th>
            </tr>
          </thead>
          <tbody>
            {costSeries.map((val, idx) => (
              <tr key={idx}>
                <td>{idx + 1}</td>
                <td>{formatUsd(val)}</td>
                <td>{formatUsd(baseSeries[idx])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </GlassCard>
  );
}
