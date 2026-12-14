import { useState } from "react";
import { formatPercent } from "../lib/format";
import styles from "./Charts.module.css";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { GlassCard } from "./GlassCard";
import { Skeleton } from "./Skeleton";

export interface TierDonutProps {
  split: Record<string, number>;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
}

const SIZE = 180;
const RADIUS = 66;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function colorForTier(key: string): string {
  if (key === "cache") return "var(--color-accent-teal)";
  if (key === "small") return "var(--color-accent-violet)";
  if (key === "large") return "var(--color-accent-indigo)";
  return "var(--color-accent-magenta)";
}

function dotClassForTier(key: string): string {
  if (key === "cache") return styles.dotCache;
  if (key === "small") return styles.dotSmall;
  return styles.dotLarge;
}

export function TierDonut({ split, loading = false, error, onRetry }: TierDonutProps) {
  const [selectedTier, setSelectedTier] = useState<string | null>(null);

  if (loading) {
    return (
      <GlassCard className={styles.chartCard} tint="teal">
        <Skeleton height="1.25rem" width="10rem" />
        <Skeleton height="12rem" variant="rect" />
      </GlassCard>
    );
  }

  if (error) {
    return (
      <ErrorState
        headingLevel="h3"
        message={error instanceof Error ? error.message : "Could not render tier split."}
        onRetry={onRetry}
        title="Tier split unavailable"
      />
    );
  }

  const entries = Object.entries(split).filter(([, count]) => count > 0);
  const total = entries.reduce((sum, [, count]) => sum + count, 0);

  if (total === 0) {
    return (
      <GlassCard className={styles.chartCard} tint="teal">
        <div className={styles.header}>
          <h3 className={styles.title}>Tier split</h3>
        </div>
        <EmptyState
          description="Cache, small, and large routing counts populate after the first requests."
          headingLevel="h3"
          title="No tier data"
        />
      </GlassCard>
    );
  }

  let cumulativeOffset = 0;
  const segments = entries.map(([key, count]) => {
    const fraction = count / total;
    const len = fraction * CIRCUMFERENCE;
    const seg = { key, count, fraction, len, offset: cumulativeOffset };
    cumulativeOffset += len;
    return seg;
  });

  const activeSeg = segments.find((s) => s.key === selectedTier);
  const centerMain = activeSeg ? formatPercent(activeSeg.fraction) : total.toLocaleString();
  const centerSub = activeSeg ? activeSeg.key : "requests";

  return (
    <GlassCard className={styles.chartCard} tint="teal">
      <div className={styles.header}>
        <h3 className={styles.title}>Tier split</h3>
        <span className={styles.summary} data-testid="tier-donut-summary">
          {total.toLocaleString()} total · {formatPercent((split.cache ?? 0) / total)} cache
        </span>
      </div>

      <div className={styles.donutWrap}>
        <svg
          aria-label={`Tier split donut across ${String(total)} requests`}
          height={SIZE}
          role="img"
          viewBox={`0 0 ${String(SIZE)} ${String(SIZE)}`}
          width={SIZE}
        >
          <circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            fill="none"
            r={RADIUS}
            stroke="var(--color-border-glass)"
            strokeWidth={18}
          />
          {segments.map((seg) => {
            const dimmed = selectedTier !== null && selectedTier !== seg.key;
            return (
              <circle
                cx={SIZE / 2}
                cy={SIZE / 2}
                fill="none"
                key={seg.key}
                opacity={dimmed ? 0.35 : 1}
                r={RADIUS}
                stroke={colorForTier(seg.key)}
                strokeDasharray={`${String(seg.len)} ${String(CIRCUMFERENCE - seg.len)}`}
                strokeDashoffset={-seg.offset}
                strokeWidth={18}
                transform={`rotate(-90 ${String(SIZE / 2)} ${String(SIZE / 2)})`}
              />
            );
          })}
          <text
            className={styles.donutCenterNum}
            dominantBaseline="middle"
            textAnchor="middle"
            x={SIZE / 2}
            y={SIZE / 2 - 6}
          >
            {centerMain}
          </text>
          <text
            className={styles.donutCenterLabel}
            dominantBaseline="middle"
            textAnchor="middle"
            x={SIZE / 2}
            y={SIZE / 2 + 16}
          >
            {centerSub}
          </text>
        </svg>

        <div className={styles.legend} role="group" aria-label="Tier split legend">
          {segments.map((seg) => {
            const isSelected = selectedTier === seg.key;
            return (
              <button
                aria-pressed={isSelected}
                className={[styles.legendBtn, isSelected ? styles.legendBtnActive : ""]
                  .filter(Boolean)
                  .join(" ")}
                key={seg.key}
                onClick={() => {
                  setSelectedTier((prev) => (prev === seg.key ? null : seg.key));
                }}
                type="button"
              >
                <span aria-hidden="true" className={`${styles.dot} ${dotClassForTier(seg.key)}`} />
                <span>
                  {seg.key}: {seg.count.toLocaleString()} ({formatPercent(seg.fraction)})
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <table className="srOnly">
        <caption>Request distribution by model tier</caption>
        <thead>
          <tr>
            <th>Tier</th>
            <th>Requests</th>
            <th>Share</th>
          </tr>
        </thead>
        <tbody>
          {segments.map((seg) => (
            <tr key={seg.key}>
              <td>{seg.key}</td>
              <td>{seg.count}</td>
              <td>{formatPercent(seg.fraction)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </GlassCard>
  );
}
