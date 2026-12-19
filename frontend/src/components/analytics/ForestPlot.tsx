import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { setAnalyticsHighlight, useAnalyticsUi } from "../../features/analytics/analyticsStore";
import type { ForestItem } from "../../features/analytics/selectors";
import { useContainerWidth } from "../../lib/useContainerWidth";
import { useReducedMotion } from "../../lib/useMediaQuery";
import { SemanticShape } from "../SemanticShape";
import styles from "./AnalyticsCharts.module.css";
import { renderMarkerGlyph } from "./chartGeometry";
import { computeNiceTicks, toneColorVar, toneSemanticKind } from "./chartUtils";

export interface ForestPlotProps {
  items: ForestItem[];
  xLabel?: string;
  zeroLabel?: string;
  valueFormat?: (v: number) => string;
  ariaLabel?: string;
}

const defaultFmt = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;

/** Horizontal forest plot showing mean differences vs random baseline with 95% confidence whiskers. */
export function ForestPlot({
  items,
  xLabel = "Accuracy difference vs matched random (percentage points)",
  zeroLabel = "0.0% (random)",
  valueFormat = defaultFmt,
  ariaLabel = "Forest plot versus random baseline",
}: ForestPlotProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(wrapRef, 560);
  const reducedMotion = useReducedMotion();
  const ui = useAnalyticsUi();
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const stacked = width < 540;
  const padLeft = stacked ? 16 : 148;
  const padRight = stacked ? 16 : 186;
  const padTop = 26;
  const rowStep = stacked ? 54 : 40;
  const padBottom = xLabel ? 44 : 28;
  const plotW = Math.max(120, width - padLeft - padRight);
  const plotH = Math.max(46, items.length * rowStep);
  const height = padTop + plotH + padBottom;

  const geom = useMemo(() => {
    if (items.length === 0) return null;
    const vals = items.flatMap((i) => [0, i.mean, i.ciLow, i.ciHigh]);
    const xTicks = computeNiceTicks(Math.min(...vals), Math.max(...vals), width < 440 ? 4 : 5);
    const xMin = xTicks[0];
    const xMax = xTicks[xTicks.length - 1];
    const xToPx = (v: number) => padLeft + ((v - xMin) / Math.max(1e-9, xMax - xMin)) * plotW;

    const rows = items.map((item, idx) => {
      const rowTop = padTop + idx * rowStep;
      const trackY = stacked ? rowTop + 32 : rowTop + rowStep / 2;
      const tone = item.beatsRandom ? ("teal" as const) : ("neutral" as const);
      return {
        item,
        idx,
        rowTop,
        trackY,
        xMean: xToPx(item.mean),
        xLow: xToPx(item.ciLow),
        xHigh: xToPx(item.ciHigh),
        tone,
        color: toneColorVar(tone),
      };
    });

    return { rows, xTicks, xToPx, zeroX: xToPx(0) };
  }, [items, width, padLeft, padTop, plotW, rowStep, stacked]);

  if (!geom) return null;

  const active = activeIdx !== null ? geom.rows[activeIdx] : null;

  const handleKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const n = geom.rows.length;
    if (n === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      e.preventDefault();
      setActiveIdx((prev) => {
        const next = prev === null ? 0 : Math.min(n - 1, prev + 1);
        setAnalyticsHighlight(geom.rows[next]?.item.id ?? null);
        return next;
      });
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      e.preventDefault();
      setActiveIdx((prev) => {
        const next = prev === null ? n - 1 : Math.max(0, prev - 1);
        setAnalyticsHighlight(geom.rows[next]?.item.id ?? null);
        return next;
      });
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIdx(0);
      setAnalyticsHighlight(geom.rows[0]?.item.id ?? null);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIdx(n - 1);
      setAnalyticsHighlight(geom.rows[n - 1]?.item.id ?? null);
    } else if (e.key === "Escape") {
      setActiveIdx(null);
      setAnalyticsHighlight(null);
    }
  };

  return (
    <div
      ref={wrapRef}
      className={styles.svgWrap}
      data-reduced-motion={reducedMotion ? "true" : undefined}
    >
      <svg
        aria-label={`${ariaLabel}: use arrow keys to inspect confidence intervals`}
        className={`${styles.svg} ${styles.focusTarget}`}
        height={height}
        onBlur={() => {
          setActiveIdx(null);
          setAnalyticsHighlight(null);
        }}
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
                strokeOpacity="0.45"
              />
              <text className={styles.axisTick} x={px} y={padTop + plotH + 15} textAnchor="middle">
                {valueFormat(t)}
              </text>
            </g>
          );
        })}

        <line
          className={styles.baselineLine}
          stroke="var(--color-text-muted)"
          x1={geom.zeroX}
          x2={geom.zeroX}
          y1={padTop - 6}
          y2={padTop + plotH}
        />
        {ui.showAnnotations && (
          <text
            className={styles.statusTag}
            fill="var(--color-text-muted)"
            textAnchor="middle"
            x={geom.zeroX}
            y={13}
          >
            {zeroLabel}
          </text>
        )}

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
          const isDimmed = ui.highlightedKey !== null && ui.highlightedKey !== r.item.id;
          return (
            <g
              key={r.item.id}
              opacity={isDimmed ? 0.3 : 1}
              style={{
                transition: reducedMotion
                  ? "none"
                  : "opacity var(--duration-tap) var(--ease-out-expo)",
              }}
              onMouseEnter={() => {
                setActiveIdx(r.idx);
                setAnalyticsHighlight(r.item.id);
              }}
              onMouseLeave={() => {
                setActiveIdx((prev) => (prev === r.idx ? null : prev));
                setAnalyticsHighlight(null);
              }}
            >
              {stacked ? (
                <>
                  <text
                    className={styles.directLabel}
                    x={padLeft}
                    y={r.rowTop + 14}
                    textAnchor="start"
                  >
                    {r.item.label}
                  </text>
                  {ui.showAnnotations && (
                    <text
                      className={styles.statusTag}
                      fill={r.color}
                      x={padLeft + plotW}
                      y={r.rowTop + 14}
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
                  {ui.showAnnotations && (
                    <text
                      className={styles.statusTag}
                      fill={r.color}
                      x={padLeft + plotW + 10}
                      y={r.trackY + 4}
                      textAnchor="start"
                    >
                      {r.item.statusText}
                    </text>
                  )}
                </>
              )}

              {ui.showCi && (
                <g stroke={r.color} strokeWidth={isActive ? 2.6 : 1.9}>
                  <line x1={r.xLow} x2={r.xHigh} y1={r.trackY} y2={r.trackY} />
                  <line x1={r.xLow} x2={r.xLow} y1={r.trackY - 4} y2={r.trackY + 4} />
                  <line x1={r.xHigh} x2={r.xHigh} y1={r.trackY - 4} y2={r.trackY + 4} />
                </g>
              )}

              {renderMarkerGlyph({
                shape: r.item.beatsRandom ? "diamond" : "square",
                cx: r.xMean,
                cy: r.trackY,
                r: isActive ? 6 : 4.8,
                fill: r.color,
              })}
            </g>
          );
        })}
      </svg>

      {active && (
        <div
          className={styles.tooltip}
          role="status"
          style={{
            left: `${Math.max(8, Math.min(Math.max(8, width - 215), active.xMean + 12))}px`,
            top: `${Math.max(8, active.trackY - 30)}px`,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <span style={{ color: active.color }}>
              <SemanticShape kind={toneSemanticKind(active.tone)} size={11} />
            </span>
            <strong>{active.item.label}</strong>
          </div>
          <div>
            Diff: {valueFormat(active.item.mean)} [{valueFormat(active.item.ciLow)},{" "}
            {valueFormat(active.item.ciHigh)}]
          </div>
          <div style={{ color: active.color }}>{active.item.statusText}</div>
        </div>
      )}
    </div>
  );
}
