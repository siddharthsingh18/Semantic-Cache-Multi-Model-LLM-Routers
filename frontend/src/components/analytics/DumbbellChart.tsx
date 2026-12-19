import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  matchesAnalyticsHighlight,
  setAnalyticsHighlight,
  useAnalyticsUi,
} from "../../features/analytics/analyticsStore";
import type { DumbbellItem } from "../../features/analytics/selectors";
import { useContainerWidth } from "../../lib/useContainerWidth";
import { useReducedMotion } from "../../lib/useMediaQuery";
import { SemanticShape } from "../SemanticShape";
import styles from "./AnalyticsCharts.module.css";
import { renderMarkerGlyph } from "./chartGeometry";
import { computeNiceTicks, toneColorVar, toneSemanticKind } from "./chartUtils";

export interface DumbbellChartProps {
  items: DumbbellItem[];
  xLabel?: string;
  valueFormat?: (v: number) => string;
  ariaLabel?: string;
}

const defaultFmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/** Horizontal paired-dot dumbbell chart highlighting before vs after values and honest neutral/not-better-than-random tags. */
export function DumbbellChart({
  items,
  xLabel,
  valueFormat = defaultFmt,
  ariaLabel = "Paired comparison dumbbell chart",
}: DumbbellChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(wrapRef, 560);
  const reducedMotion = useReducedMotion();
  const ui = useAnalyticsUi();
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const stackedRows = width < 520;
  const hasStatus = items.some((item) => Boolean(item.statusText));
  const padLeft = stackedRows ? 16 : 158;
  const padRight = stackedRows ? 16 : hasStatus ? 156 : 28;
  const padTop = 26;
  const rowStep = stackedRows ? 56 : 42;
  const padBottom = xLabel ? 44 : 28;
  const plotW = Math.max(120, width - padLeft - padRight);
  const plotH = Math.max(48, items.length * rowStep);
  const height = padTop + plotH + padBottom;

  const geom = useMemo(() => {
    if (items.length === 0) return null;
    const vals = items.flatMap((d) => [d.before, d.after]);
    const xTicks = computeNiceTicks(Math.min(...vals), Math.max(...vals), width < 440 ? 4 : 5);
    const xMin = xTicks[0];
    const xMax = xTicks[xTicks.length - 1];
    const xToPx = (v: number) => padLeft + ((v - xMin) / Math.max(1e-9, xMax - xMin)) * plotW;

    const rows = items.map((item, idx) => {
      const rowTop = padTop + idx * rowStep;
      const trackY = stackedRows ? rowTop + 34 : rowTop + rowStep / 2;
      const tone = item.neutral ? ("neutral" as const) : ("teal" as const);
      return {
        item,
        idx,
        rowTop,
        trackY,
        xBefore: xToPx(item.before),
        xAfter: xToPx(item.after),
        color: toneColorVar(tone),
        tone,
      };
    });

    const firstBefore = items[0]?.beforeLabel ?? "Baseline";
    const firstAfter = items[0]?.afterLabel ?? "Measured";
    return { rows, xTicks, xToPx, firstBefore, firstAfter };
  }, [items, width, padLeft, padTop, plotW, rowStep, stackedRows]);

  if (!geom) return null;

  const active = activeIdx !== null ? geom.rows[activeIdx] : null;

  const handleKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const n = geom.rows.length;
    if (n === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      e.preventDefault();
      setActiveIdx((prev) => (prev === null ? 0 : Math.min(n - 1, prev + 1)));
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      e.preventDefault();
      setActiveIdx((prev) => (prev === null ? n - 1 : Math.max(0, prev - 1)));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIdx(n - 1);
    } else if (e.key === "Escape") {
      setActiveIdx(null);
    }
  };

  return (
    <div
      ref={wrapRef}
      className={styles.svgWrap}
      data-reduced-motion={reducedMotion ? "true" : undefined}
    >
      <svg
        aria-label={`${ariaLabel}: use arrow keys to inspect rows`}
        className={`${styles.svg} ${styles.focusTarget}`}
        height={height}
        onBlur={() => setActiveIdx(null)}
        onKeyDown={handleKeyDown}
        role="img"
        tabIndex={0}
        viewBox={`0 0 ${width} ${height}`}
        width={width}
      >
        {geom.xTicks.map((t) => {
          const px = geom.xToPx(t);
          return (
            <g key={`x-${t}`}>
              <line
                className={styles.gridLine}
                x1={px}
                x2={px}
                y1={padTop}
                y2={padTop + plotH}
                strokeOpacity="0.5"
              />
              <text className={styles.axisTick} x={px} y={padTop + plotH + 15} textAnchor="middle">
                {valueFormat(t)}
              </text>
            </g>
          );
        })}

        {xLabel && (
          <text
            className={styles.axisUnit}
            x={padLeft + plotW / 2}
            y={height - 4}
            textAnchor="middle"
          >
            {xLabel}
          </text>
        )}

        {geom.rows.map((r) => {
          const isActive = activeIdx === r.idx;
          const isLit = matchesAnalyticsHighlight(ui.highlightedKey, [r.item.label]);
          const statusColor = r.item.neutral
            ? "var(--color-text-muted)"
            : "var(--color-tier-cache)";
          return (
            <g
              key={`${r.item.label}-${r.idx}`}
              opacity={isLit ? 1 : 0.28}
              style={{
                transition: reducedMotion
                  ? "none"
                  : "opacity var(--duration-tap) var(--ease-out-expo)",
              }}
              onMouseEnter={() => {
                setActiveIdx(r.idx);
                setAnalyticsHighlight(r.item.label);
              }}
              onMouseLeave={() => {
                setActiveIdx((prev) => (prev === r.idx ? null : prev));
                setAnalyticsHighlight(null);
              }}
            >
              {isActive && (
                <rect
                  x={padLeft - 4}
                  y={r.rowTop + 2}
                  width={plotW + 8}
                  height={rowStep - 4}
                  rx={6}
                  fill="var(--color-bg-surface)"
                  fillOpacity={0.65}
                />
              )}

              {stackedRows ? (
                <>
                  <text
                    className={styles.directLabel}
                    x={padLeft}
                    y={r.rowTop + 15}
                    textAnchor="start"
                  >
                    {r.item.label}
                  </text>
                  {r.item.statusText && (
                    <text
                      className={styles.statusTag}
                      fill={statusColor}
                      x={padLeft + plotW}
                      y={r.rowTop + 15}
                      textAnchor="end"
                    >
                      {r.item.statusText}
                    </text>
                  )}
                </>
              ) : (
                <>
                  <text
                    className={styles.directLabel}
                    x={padLeft - 10}
                    y={r.trackY + 4}
                    textAnchor="end"
                  >
                    {r.item.label}
                  </text>
                  {r.item.statusText && (
                    <text
                      className={styles.statusTag}
                      fill={statusColor}
                      x={padLeft + plotW + 10}
                      y={r.trackY + 4}
                      textAnchor="start"
                    >
                      {r.item.statusText}
                    </text>
                  )}
                </>
              )}

              <line
                stroke="var(--color-border-glass)"
                strokeOpacity="0.65"
                strokeWidth={1}
                x1={padLeft}
                x2={padLeft + plotW}
                y1={r.trackY}
                y2={r.trackY}
              />

              <line
                stroke={r.color}
                strokeDasharray={r.item.neutral ? "4 3" : undefined}
                strokeWidth={isActive ? 3.2 : 2.5}
                x1={r.xBefore}
                x2={r.xAfter}
                y1={r.trackY}
                y2={r.trackY}
              />

              <circle
                cx={r.xBefore}
                cy={r.trackY}
                fill="var(--color-bg-base)"
                r={isActive ? 5.5 : 4.5}
                stroke="var(--color-text-muted)"
                strokeWidth={2}
              />

              {renderMarkerGlyph({
                shape: r.item.neutral ? "square" : "diamond",
                cx: r.xAfter,
                cy: r.trackY,
                r: isActive ? 6 : 5,
                fill: r.color,
              })}
            </g>
          );
        })}
      </svg>

      <div className={styles.legendRow} role="list">
        <span className={styles.legendItem} role="listitem">
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
            <circle
              cx="6"
              cy="6"
              r="4"
              fill="var(--color-bg-base)"
              stroke="var(--color-text-muted)"
              strokeWidth="2"
            />
          </svg>
          <span>{geom.firstBefore}</span>
        </span>
        <span className={styles.legendItem} role="listitem">
          <span style={{ color: "var(--color-tier-cache)" }}>
            <SemanticShape kind="cache" size={12} />
          </span>
          <span>{geom.firstAfter}</span>
        </span>
        {items.some((i) => i.neutral) && (
          <span className={styles.legendItem} role="listitem">
            <span style={{ color: "var(--color-text-muted)" }}>
              <SemanticShape kind={toneSemanticKind("neutral")} size={12} />
            </span>
            <span>Within noise / neutral</span>
          </span>
        )}
      </div>

      {active && (
        <div
          className={styles.tooltip}
          role="status"
          style={{
            left: `${Math.max(8, Math.min(Math.max(8, width - 210), Math.max(active.xBefore, active.xAfter) + 12))}px`,
            top: `${Math.max(8, active.trackY - 34)}px`,
          }}
        >
          <strong>{active.item.label}</strong>
          <div>
            {active.item.beforeLabel}: {valueFormat(active.item.before)} → {active.item.afterLabel}:{" "}
            {valueFormat(active.item.after)}
          </div>
          {active.item.statusText && (
            <div
              style={{
                color: active.item.neutral ? "var(--color-text-muted)" : "var(--color-tier-cache)",
              }}
            >
              {active.item.statusText}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
