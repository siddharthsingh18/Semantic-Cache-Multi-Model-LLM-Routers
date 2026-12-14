import { type KeyboardEvent, useId, useRef, useState } from "react";
import { formatUsd } from "../lib/format";
import { useContainerWidth } from "../lib/useContainerWidth";
import { useReducedMotion } from "../lib/useMediaQuery";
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

const HEIGHT = 220;
const PAD = { top: 20, right: 16, bottom: 28, left: 52 };

export function CostChart({
  cumCost,
  cumBase,
  baselineEstimated = false,
  loading = false,
  error,
  onRetry,
}: CostChartProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const width = useContainerWidth(wrapRef, 520);
  const reducedMotion = useReducedMotion();
  const gradId = useId();
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  if (loading) {
    return (
      <GlassCard className={styles.chartCard} tint="violet">
        <Skeleton height="1.25rem" width="12rem" />
        <Skeleton height="13rem" variant="rect" />
      </GlassCard>
    );
  }

  if (error) {
    return (
      <ErrorState
        headingLevel="h3"
        message={error instanceof Error ? error.message : "Could not render cumulative spend."}
        onRetry={onRetry}
        title="Spend chart unavailable"
      />
    );
  }

  const count = Math.min(cumCost.length, cumBase.length);
  if (count === 0) {
    return (
      <GlassCard className={styles.chartCard} tint="violet">
        <div className={styles.header}>
          <h3 className={styles.title}>Cumulative spend</h3>
        </div>
        <EmptyState
          description="Send or replay prompts to compare cumulative gateway cost against the always-large baseline."
          headingLevel="h3"
          title="No spend data"
        />
      </GlassCard>
    );
  }

  const plotW = Math.max(120, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const maxVal = Math.max(0.0001, ...cumBase.slice(0, count), ...cumCost.slice(0, count));

  const xAt = (idx: number) =>
    count <= 1 ? PAD.left + plotW / 2 : PAD.left + (idx / (count - 1)) * plotW;
  const yAt = (val: number) => PAD.top + plotH - (val / maxVal) * plotH;

  const costPoints = cumCost
    .slice(0, count)
    .map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`);
  const basePoints = cumBase
    .slice(0, count)
    .map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`);
  const costPath = `M ${costPoints.join(" L ")}`;
  const basePath = `M ${basePoints.join(" L ")}`;
  const areaPath = `${costPath} L ${xAt(count - 1).toFixed(1)},${(PAD.top + plotH).toFixed(1)} L ${xAt(0).toFixed(1)},${(PAD.top + plotH).toFixed(1)} Z`;

  const displayIdx = activeIdx !== null ? Math.min(count - 1, activeIdx) : count - 1;
  const finalCost = cumCost[count - 1];
  const finalBase = cumBase[count - 1];

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const cur = activeIdx ?? count - 1;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setActiveIdx(Math.max(0, cur - 1));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setActiveIdx(Math.min(count - 1, cur + 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIdx(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIdx(count - 1);
    }
  };

  return (
    <GlassCard className={styles.chartCard} tint="violet">
      <div className={styles.header}>
        <h3 className={styles.title}>Cumulative spend</h3>
        <span className={styles.summary} data-testid="cost-chart-summary">
          Gateway {formatUsd(finalCost)} vs Baseline {formatUsd(finalBase)}
          {baselineEstimated ? " (est.)" : ""}
        </span>
      </div>

      <div className={styles.wrap} ref={wrapRef}>
        <svg
          aria-label={`Cumulative spend chart: Gateway ${formatUsd(finalCost)} vs always-large baseline ${formatUsd(finalBase)}. Use left and right arrow keys to inspect samples.`}
          className={styles.svg}
          onKeyDown={handleKeyDown}
          onMouseLeave={() => {
            setActiveIdx(null);
          }}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * width - PAD.left;
            const norm = Math.min(1, Math.max(0, relX / plotW));
            setActiveIdx(Math.round(norm * (count - 1)));
          }}
          role="img"
          tabIndex={0}
          viewBox={`0 0 ${String(width)} ${String(HEIGHT)}`}
        >
          <defs>
            <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--color-accent-teal)" stopOpacity="0.34" />
              <stop offset="100%" stopColor="var(--color-accent-teal)" stopOpacity="0" />
            </linearGradient>
          </defs>

          {[0, 0.5, 1].map((frac) => {
            const y = PAD.top + plotH * (1 - frac);
            const label = formatUsd(maxVal * frac);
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
                  {label}
                </text>
              </g>
            );
          })}

          <path d={areaPath} fill={`url(#${gradId})`} />
          <path className={styles.baseLine} d={basePath} />
          <path
            className={[styles.costLine, !reducedMotion ? styles.animateStroke : ""]
              .filter(Boolean)
              .join(" ")}
            d={costPath}
          />

          <line
            className={styles.markerLineP50}
            x1={xAt(displayIdx)}
            x2={xAt(displayIdx)}
            y1={PAD.top}
            y2={PAD.top + plotH}
          />
          <circle
            cx={xAt(displayIdx)}
            cy={yAt(cumCost[displayIdx])}
            fill="var(--color-accent-teal)"
            r={4.5}
          />
          <circle
            cx={xAt(displayIdx)}
            cy={yAt(cumBase[displayIdx])}
            fill="var(--color-text-muted)"
            r={3.5}
          />
        </svg>
      </div>

      <div aria-live="polite" className={styles.readout}>
        Sample {displayIdx + 1}/{count}: Gateway {formatUsd(cumCost[displayIdx])} · Baseline{" "}
        {formatUsd(cumBase[displayIdx])}
      </div>

      <table className="srOnly">
        <caption>Cumulative spend series</caption>
        <thead>
          <tr>
            <th>Sample</th>
            <th>Gateway cost</th>
            <th>Baseline cost</th>
          </tr>
        </thead>
        <tbody>
          {cumCost.slice(0, count).map((c, idx) => (
            <tr key={idx}>
              <td>{idx + 1}</td>
              <td>{formatUsd(c)}</td>
              <td>{formatUsd(cumBase[idx])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </GlassCard>
  );
}
