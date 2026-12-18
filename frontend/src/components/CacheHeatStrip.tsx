import { type KeyboardEvent, type PointerEvent, useState } from "react";
import { formatPercent } from "../lib/format";
import styles from "./CacheHeatStrip.module.css";
import { ChartEmptyGuide } from "./ChartEmptyGuide";
import { GlassCard } from "./GlassCard";

export interface CacheHeatStripProps {
  hitSeries?: number[];
  fallbackHitRate: number;
}

function cellAppearance(rate: number): { background: string; boxShadow?: string } {
  const clamped = Math.max(0, Math.min(1, rate));
  if (clamped >= 0.75) {
    const alpha = (0.52 + clamped * 0.44).toFixed(2);
    return {
      background: `color-mix(in srgb, var(--color-tier-cache) ${String(Math.round(Number(alpha) * 100))}%, transparent)`,
      boxShadow: "0 0 8px rgba(45, 212, 191, 0.24)",
    };
  }
  if (clamped >= 0.35) {
    return {
      background: "var(--color-tier-small-soft)",
    };
  }
  if (clamped > 0) {
    return { background: "var(--color-tier-large-soft)" };
  }
  return {
    background: "color-mix(in srgb, var(--color-text-muted) 16%, var(--color-bg-surface))",
  };
}

/**
 * Horizontal cache hit-rate strip over recent telemetry windows with soft glow
 * cells, frosted-glass readout, pointer scrubbing, and ArrowLeft/ArrowRight access.
 */
export function CacheHeatStrip({ hitSeries, fallbackHitRate }: CacheHeatStripProps) {
  const series = hitSeries && hitSeries.length > 0 ? hitSeries : [fallbackHitRate];
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  if (series.length === 0) {
    return (
      <GlassCard className={styles.card} tint="neutral">
        <div className={styles.header}>
          <h3 className={styles.title}>Cache hit strip</h3>
        </div>
        <ChartEmptyGuide
          description="Hit-rate windows appear as traffic flows through cache."
          subTitle="No cache window data"
          variant="strip"
        />
      </GlassCard>
    );
  }

  const peak = Math.max(...series);
  const avg = series.reduce((a, b) => a + b, 0) / series.length;
  const currentIdx = activeIdx ?? series.length - 1;

  const updateIndexFromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const norm = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const idx = Math.min(series.length - 1, Math.floor(norm * series.length));
    setActiveIdx(idx);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const base = activeIdx ?? 0;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      setActiveIdx(Math.min(series.length - 1, base + 1));
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      setActiveIdx(Math.max(0, base - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIdx(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIdx(series.length - 1);
    }
  };

  return (
    <GlassCard className={styles.card} tint="teal">
      <div className={styles.header}>
        <h3 className={styles.title}>Cache hit strip</h3>
        <span className={styles.summary} data-testid="cache-heat-summary">
          Avg {formatPercent(avg)} · Peak {formatPercent(peak)} across {series.length}{" "}
          {series.length === 1 ? "window" : "windows"}
        </span>
      </div>

      <div className={styles.stripWrap} data-testid="cache-heat-strip">
        {activeIdx !== null && (
          <div className={styles.frostedTooltip} role="presentation">
            Window {activeIdx + 1}/{series.length}: {formatPercent(series[activeIdx])} hits
          </div>
        )}
        <div
          aria-label={`Cache hit rate heat strip across ${String(series.length)} time windows`}
          aria-valuemax={series.length}
          aria-valuemin={1}
          aria-valuenow={currentIdx + 1}
          aria-valuetext={`Window ${String(currentIdx + 1)} of ${String(series.length)}: ${formatPercent(series[currentIdx])} cache hit rate`}
          className={styles.cells}
          onBlur={() => {
            setActiveIdx(null);
          }}
          onFocus={() => {
            setActiveIdx((prev) => prev ?? 0);
          }}
          onKeyDown={handleKeyDown}
          onPointerDown={updateIndexFromPointer}
          onPointerLeave={() => {
            setActiveIdx(null);
          }}
          onPointerMove={updateIndexFromPointer}
          role="slider"
          tabIndex={0}
        >
          {series.map((rate, idx) => {
            const isSelected = activeIdx === idx;
            const dimmed = activeIdx !== null && !isSelected;
            return (
              <span
                aria-hidden="true"
                className={[styles.pill, isSelected ? styles.pillActive : ""]
                  .filter(Boolean)
                  .join(" ")}
                key={idx}
                style={{ ...cellAppearance(rate), opacity: dimmed ? 0.42 : 1 }}
              />
            );
          })}
        </div>
      </div>

      <div className="srOnly">
        <table>
          <caption>Cache hit rate over recent windows</caption>
          <thead>
            <tr>
              <th>Window</th>
              <th>Hit rate</th>
            </tr>
          </thead>
          <tbody>
            {series.map((rate, idx) => (
              <tr key={idx}>
                <td>{idx + 1}</td>
                <td>{formatPercent(rate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </GlassCard>
  );
}
