import { type KeyboardEvent, type MouseEvent, useId, useRef, useState } from "react";
import { formatPercent } from "../lib/format";
import { useContainerWidth } from "../lib/useContainerWidth";
import { bandForHitRate, buildHeatCells, type HeatBand } from "./chartHelpers";
import styles from "./Charts.module.css";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { GlassCard } from "./GlassCard";
import { Skeleton } from "./Skeleton";

export interface CacheHeatStripProps {
  hitRate: number;
  hitSeries?: number[];
  cumCost: number[];
  cumBase: number[];
  latencies?: number[];
  total: number;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
}

const STRIP_HEIGHT = 96;
const PAD = { top: 14, right: 10, bottom: 26, left: 10 };

const BAND_META: Array<{
  key: HeatBand;
  label: string;
  range: string;
  colorClass: string;
  fill: string;
  glow: string;
}> = [
  {
    key: "cold",
    label: "Cold",
    range: "< 25%",
    colorClass: styles.heatCold,
    fill: "var(--color-heat-cold-fill)",
    glow: "var(--color-heat-cold-glow)",
  },
  {
    key: "warming",
    label: "Warming",
    range: "25–54%",
    colorClass: styles.heatWarming,
    fill: "var(--color-heat-warming-fill)",
    glow: "var(--color-heat-warming-glow)",
  },
  {
    key: "warm",
    label: "Warm",
    range: "55–79%",
    colorClass: styles.heatWarm,
    fill: "var(--color-heat-warm-fill)",
    glow: "var(--color-heat-warm-glow)",
  },
  {
    key: "hot",
    label: "Hot",
    range: "≥ 80%",
    colorClass: styles.heatHot,
    fill: "var(--color-heat-hot-fill)",
    glow: "var(--color-heat-hot-glow)",
  },
];

const BAND_LOOKUP: Record<HeatBand, (typeof BAND_META)[number]> = {
  cold: BAND_META[0],
  warming: BAND_META[1],
  warm: BAND_META[2],
  hot: BAND_META[3],
};

export function CacheHeatStrip({
  hitRate,
  hitSeries,
  cumCost,
  cumBase,
  latencies = [],
  total,
  loading = false,
  error,
  onRetry,
}: CacheHeatStripProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const measuredWidth = useContainerWidth(containerRef, 560);
  const glowFilterId = useId();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [highlightBand, setHighlightBand] = useState<HeatBand | null>(null);

  if (loading && total === 0) {
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Cache hit heat strip</h3>
        </div>
        <Skeleton height="7.5rem" variant="rect" />
      </GlassCard>
    );
  }

  if (error && total === 0) {
    const message = error instanceof Error ? error.message : "Failed to load cache heat strip.";
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Cache hit heat strip</h3>
        </div>
        <ErrorState
          headingLevel="h3"
          message={message}
          onRetry={onRetry}
          title="Heat strip unavailable"
        />
      </GlassCard>
    );
  }

  if (total === 0) {
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Cache hit heat strip</h3>
        </div>
        <EmptyState
          description="Soft glowing timeline cells illuminate as cache hit rate builds over time."
          headingLevel="h3"
          title="No cache timeline"
        />
      </GlassCard>
    );
  }

  const cells = buildHeatCells({ hitRate, hitSeries, cumCost, cumBase, latencies, total });
  const width = Math.max(220, measuredWidth);
  const plotW = Math.max(80, width - PAD.left - PAD.right);
  const cellH = STRIP_HEIGHT - PAD.top - PAD.bottom;
  const stepW = plotW / Math.max(1, cells.length);
  const gap = Math.max(2, Math.min(6, stepW * 0.16));
  const cellW = Math.max(4, stepW - gap);

  const handleMouseMove = (event: MouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * width;
    const ratio = Math.max(0, Math.min(0.9999, (svgX - PAD.left) / plotW));
    const idx = Math.floor(ratio * cells.length);
    setActiveIndex(Math.max(0, Math.min(cells.length - 1, idx)));
  };

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const current = activeIndex ?? 0;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      setActiveIndex(Math.min(cells.length - 1, current + 1));
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      setActiveIndex(Math.max(0, current - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(cells.length - 1);
    } else if (event.key === "Escape") {
      setActiveIndex(null);
    }
  };

  const activeRate = activeIndex !== null ? cells[activeIndex] : null;
  const activeBand = activeRate !== null ? bandForHitRate(activeRate) : null;
  const activeLeftPct =
    activeIndex !== null
      ? Math.max(18, Math.min(82, ((PAD.left + (activeIndex + 0.5) * stepW) / width) * 100))
      : 50;

  const peakRate = Math.max(...cells);
  const summaryLabel = `Cache hit heat strip across ${String(cells.length)} chronological windows: overall ${formatPercent(hitRate)}, peak window ${formatPercent(peakRate)}. Use left and right arrow keys to inspect individual time cells.`;

  return (
    <GlassCard className={styles.card}>
      <div className={styles.header}>
        <h3 className={styles.title}>Cache hit heat strip</h3>
        <span className={styles.subtitle}>
          hit rate over time · {formatPercent(hitRate)} overall · peak {formatPercent(peakRate)}
        </span>
      </div>

      <div aria-label="Cache heat intensity legend" className={styles.legendInline} role="group">
        {BAND_META.map((band) => {
          const isSelected = highlightBand === band.key;
          const isDimmed = highlightBand !== null && highlightBand !== band.key;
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
              key={band.key}
              onBlur={() => {
                setHighlightBand(null);
              }}
              onClick={() => {
                setHighlightBand((prev) => (prev === band.key ? null : band.key));
              }}
              onFocus={() => {
                setHighlightBand(band.key);
              }}
              onMouseEnter={() => {
                setHighlightBand(band.key);
              }}
              onMouseLeave={() => {
                setHighlightBand(null);
              }}
              type="button"
            >
              <span aria-hidden="true" className={`${styles.dot} ${band.colorClass}`} />
              <span>
                {band.label} ({band.range})
              </span>
            </button>
          );
        })}
      </div>

      <div className={styles.chartWrap} data-testid="cache-heat-strip" ref={containerRef}>
        <svg
          aria-label={summaryLabel}
          className={`${styles.svg} ${styles.svgInteractive}`}
          onBlur={() => {
            setActiveIndex(null);
          }}
          onFocus={() => {
            setActiveIndex((prev) => prev ?? 0);
          }}
          onKeyDown={handleKeyDown}
          onMouseLeave={() => {
            setActiveIndex(null);
          }}
          onMouseMove={handleMouseMove}
          role="img"
          tabIndex={0}
          viewBox={`0 0 ${String(width)} ${String(STRIP_HEIGHT)}`}
        >
          <defs>
            <filter height="200%" id={glowFilterId} width="200%" x="-50%" y="-50%">
              <feGaussianBlur stdDeviation="5" />
            </filter>
          </defs>

          {cells.map((rate, idx) => {
            const band = bandForHitRate(rate);
            const meta = BAND_LOOKUP[band];
            const isDimmed =
              (highlightBand !== null && highlightBand !== band) ||
              (activeIndex !== null && activeIndex !== idx);
            const isActive = activeIndex === idx;
            const heightFactor =
              band === "cold" ? 0.48 : band === "warming" ? 0.66 : band === "warm" ? 0.84 : 1;
            const barH = Math.max(14, Math.round(cellH * heightFactor));
            const x = PAD.left + idx * stepW + gap / 2;
            const y = PAD.top + (cellH - barH);

            return (
              <g
                className={isDimmed ? `${styles.barGroup} ${styles.barGroupDim}` : styles.barGroup}
                data-band={band}
                data-dimmed={isDimmed ? "true" : "false"}
                data-testid="heat-cell"
                key={idx}
              >
                <rect
                  fill={meta.glow}
                  filter={`url(#${glowFilterId})`}
                  height={barH + 4}
                  opacity={0.45 + rate * 0.55}
                  rx={8}
                  width={cellW}
                  x={x}
                  y={y - 2}
                />
                <rect
                  fill={meta.fill}
                  height={barH}
                  rx={6}
                  stroke={isActive ? "var(--color-text-primary)" : "var(--color-border-subtle)"}
                  strokeWidth={isActive ? 1.75 : 1}
                  width={cellW}
                  x={x}
                  y={y}
                />
              </g>
            );
          })}

          <text className={styles.axisLabel} x={PAD.left} y={STRIP_HEIGHT - 6}>
            Earlier
          </text>
          <text
            className={styles.axisLabel}
            textAnchor="end"
            x={width - PAD.right}
            y={STRIP_HEIGHT - 6}
          >
            Now
          </text>
        </svg>

        {activeIndex !== null && activeRate !== null && activeBand !== null && (
          <div
            className={styles.glassTooltip}
            data-testid="heat-strip-tooltip"
            role="status"
            style={{
              bottom: "calc(100% + 0.4rem)",
              left: `${String(activeLeftPct)}%`,
              top: "auto",
              transform: "translateX(-50%)",
            }}
          >
            <div className={styles.tooltipTitle}>
              Window {activeIndex + 1} / {cells.length}
            </div>
            <div className={styles.tooltipRow}>
              <span>Hit rate</span>
              <span className={styles.tooltipVal}>{formatPercent(activeRate)}</span>
            </div>
            <div className={styles.tooltipRow}>
              <span>Intensity</span>
              <span className={styles.tooltipVal}>{BAND_LOOKUP[activeBand].label}</span>
            </div>
          </div>
        )}

        <table className={styles.srOnly}>
          <caption>Chronological cache hit rate windows</caption>
          <thead>
            <tr>
              <th scope="col">Window</th>
              <th scope="col">Hit rate</th>
              <th scope="col">Intensity</th>
            </tr>
          </thead>
          <tbody>
            {cells.map((rate, idx) => (
              <tr key={idx}>
                <td>{idx + 1}</td>
                <td>{formatPercent(rate)}</td>
                <td>{BAND_LOOKUP[bandForHitRate(rate)].label}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </GlassCard>
  );
}
