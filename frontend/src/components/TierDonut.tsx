import { type CSSProperties, type KeyboardEvent, useRef, useState } from "react";
import { useContainerWidth } from "../lib/useContainerWidth";
import styles from "./Charts.module.css";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { GlassCard } from "./GlassCard";
import { Skeleton } from "./Skeleton";

export type TierKey = "cache" | "small" | "large";

export interface TierDonutProps {
  split: Record<string, number>;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
}

const TIER_META: Array<{ key: TierKey; label: string; color: string; dotClass: string }> = [
  {
    key: "cache",
    label: "Served from cache",
    color: "var(--color-tier-cache)",
    dotClass: styles.dotCache,
  },
  {
    key: "small",
    label: "Small model",
    color: "var(--color-tier-small)",
    dotClass: styles.dotSmall,
  },
  {
    key: "large",
    label: "Large model",
    color: "var(--color-tier-large)",
    dotClass: styles.dotLarge,
  },
];

export function TierDonut({ split, loading = false, error, onRetry }: TierDonutProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const measuredWidth = useContainerWidth(containerRef, 220);
  const [activeTier, setActiveTier] = useState<TierKey | null>(null);

  const splitMap = new Map(Object.entries(split));
  const counts: Record<TierKey, number> = {
    cache: splitMap.get("cache") ?? 0,
    small: splitMap.get("small") ?? 0,
    large: splitMap.get("large") ?? 0,
  };
  const total = counts.cache + counts.small + counts.large;

  if (loading && total === 0) {
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Where requests went</h3>
        </div>
        <Skeleton height="12rem" variant="rect" />
      </GlassCard>
    );
  }

  if (error && total === 0) {
    const message = error instanceof Error ? error.message : "Failed to load tier split.";
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Where requests went</h3>
        </div>
        <ErrorState
          headingLevel="h3"
          message={message}
          onRetry={onRetry}
          title="Tier split unavailable"
        />
      </GlassCard>
    );
  }

  if (total === 0) {
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Where requests went</h3>
        </div>
        <EmptyState
          description="Cache, small, and large tier counts appear once traffic arrives."
          headingLevel="h3"
          title="No tier split"
        />
      </GlassCard>
    );
  }

  const size = Math.max(168, Math.min(210, measuredWidth));
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.36;
  const strokeWidth = Math.max(18, size * 0.11);
  const circumference = 2 * Math.PI * radius;

  let cumulativeRatio = 0;
  const segments = TIER_META.map((tier) => {
    const count = counts[tier.key];
    const ratio = total > 0 ? count / total : 0;
    const arcLen = ratio * circumference;
    const startAngle = -90 + cumulativeRatio * 360;
    cumulativeRatio += ratio;
    return {
      ...tier,
      count,
      pct: Math.round(ratio * 100),
      arcLen,
      startAngle,
    };
  });

  const activeSeg = activeTier ? (segments.find((s) => s.key === activeTier) ?? null) : null;
  const centreNumber = activeSeg ? activeSeg.count.toLocaleString() : total.toLocaleString();
  const centreCaption = activeSeg ? `${activeSeg.key} (${String(activeSeg.pct)}%)` : "requests";

  const populatedTiers = segments.filter((s) => s.count > 0).map((s) => s.key);
  const handleSvgKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (populatedTiers.length === 0) return;
    if (event.key === "Escape") {
      setActiveTier(null);
      return;
    }
    if (
      event.key === "ArrowRight" ||
      event.key === "ArrowDown" ||
      event.key === "ArrowLeft" ||
      event.key === "ArrowUp"
    ) {
      event.preventDefault();
      const idx = activeTier ? populatedTiers.indexOf(activeTier) : -1;
      const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
      const nextIdx = idx === -1 ? 0 : (idx + step + populatedTiers.length) % populatedTiers.length;
      setActiveTier(populatedTiers[nextIdx]);
    }
  };

  const summary = `Tier split across ${String(total)} requests: cache ${String(counts.cache)}, small ${String(counts.small)}, large ${String(counts.large)}. Use arrow keys or the legend to inspect tiers.`;

  return (
    <GlassCard className={styles.card}>
      <div className={styles.header}>
        <h3 className={styles.title}>Where requests went</h3>
        <span className={styles.subtitle}>cache · small · large</span>
      </div>

      <div className={styles.donutLayout} ref={containerRef}>
        <div className={styles.donutStage}>
          <svg
            aria-label={summary}
            className={`${styles.svg} ${styles.svgInteractive}`}
            height={size}
            onBlur={() => {
              setActiveTier(null);
            }}
            onFocus={() => {
              setActiveTier((prev) => prev ?? populatedTiers[0]);
            }}
            onKeyDown={handleSvgKeyDown}
            onMouseLeave={() => {
              setActiveTier(null);
            }}
            role="img"
            tabIndex={0}
            viewBox={`0 0 ${String(size)} ${String(size)}`}
            width={size}
          >
            <circle
              className={styles.donutTrack}
              cx={cx}
              cy={cy}
              r={radius}
              strokeWidth={strokeWidth}
            />
            {segments.map((seg) => {
              if (seg.count <= 0) return null;
              const isDimmed = activeTier !== null && activeTier !== seg.key;
              const segDash = (seg.arcLen / circumference) * 1000;
              const arcStyle = { "--seg-dash": String(segDash) } as CSSProperties;
              return (
                <circle
                  className={
                    isDimmed
                      ? `${styles.donutArc} ${styles.donutArcDim} ${styles.drawArc}`
                      : `${styles.donutArc} ${styles.drawArc}`
                  }
                  cx={cx}
                  cy={cy}
                  key={seg.key}
                  onMouseEnter={() => {
                    setActiveTier(seg.key);
                  }}
                  pathLength={1000}
                  r={radius}
                  stroke={seg.color}
                  strokeDasharray={`${String(segDash)} 1000`}
                  strokeWidth={strokeWidth}
                  style={arcStyle}
                  transform={`rotate(${String(seg.startAngle)} ${String(cx)} ${String(cy)})`}
                />
              );
            })}
            <text
              className={styles.donutValue}
              data-testid="donut-centre-value"
              textAnchor="middle"
              x={cx}
              y={cy + 4}
            >
              {centreNumber}
            </text>
            <text
              className={styles.donutLabel}
              data-testid="donut-centre-label"
              textAnchor="middle"
              x={cx}
              y={cy + 22}
            >
              {centreCaption}
            </text>
          </svg>

          {activeSeg && (
            <div
              className={styles.glassTooltip}
              data-testid="donut-chart-tooltip"
              role="status"
              style={{
                left: "50%",
                transform: "translateX(-50%)",
              }}
            >
              <div className={styles.tooltipTitle}>{activeSeg.label}</div>
              <div className={styles.tooltipRow}>
                <span>Requests</span>
                <span className={styles.tooltipVal}>{activeSeg.count.toLocaleString()}</span>
              </div>
              <div className={styles.tooltipRow}>
                <span>Share</span>
                <span className={styles.tooltipVal}>{activeSeg.pct}%</span>
              </div>
            </div>
          )}
        </div>

        <div className={styles.legendList} role="group" aria-label="Tier breakdown legend">
          {segments.map((seg) => {
            const isSelected = activeTier === seg.key;
            const isDimmed = activeTier !== null && activeTier !== seg.key;
            return (
              <button
                aria-pressed={isSelected}
                className={[
                  styles.legendButton,
                  isSelected ? styles.legendButtonActive : "",
                  isDimmed ? styles.legendButtonDim : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                data-dimmed={isDimmed ? "true" : "false"}
                key={seg.key}
                onBlur={() => {
                  setActiveTier(null);
                }}
                onClick={() => {
                  setActiveTier((prev) => (prev === seg.key ? null : seg.key));
                }}
                onFocus={() => {
                  setActiveTier(seg.key);
                }}
                onMouseEnter={() => {
                  setActiveTier(seg.key);
                }}
                onMouseLeave={() => {
                  setActiveTier(null);
                }}
                type="button"
              >
                <span className={styles.legendLeft}>
                  <span aria-hidden="true" className={`${styles.dot} ${seg.dotClass}`} />
                  <span>{seg.label}</span>
                </span>
                <span className={styles.legendValue}>
                  {seg.count.toLocaleString()} ({seg.pct}%)
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <table className={styles.srOnly}>
        <caption>Request distribution by tier</caption>
        <thead>
          <tr>
            <th scope="col">Tier</th>
            <th scope="col">Requests</th>
            <th scope="col">Share</th>
          </tr>
        </thead>
        <tbody>
          {segments.map((seg) => (
            <tr key={seg.key}>
              <td>{seg.label}</td>
              <td>{seg.count}</td>
              <td>{seg.pct}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </GlassCard>
  );
}
