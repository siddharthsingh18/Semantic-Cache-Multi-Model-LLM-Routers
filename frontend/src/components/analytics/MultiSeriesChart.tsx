import { useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  matchesAnalyticsHighlight,
  setAnalyticsHighlight,
  useAnalyticsUi,
} from "../../features/analytics/analyticsStore";
import type { LineSeries } from "../../features/analytics/selectors";
import { useContainerWidth } from "../../lib/useContainerWidth";
import { useReducedMotion } from "../../lib/useMediaQuery";
import { SemanticShape } from "../SemanticShape";
import styles from "./AnalyticsCharts.module.css";
import {
  computeLogTicks,
  deconflictVerticalPositions,
  renderMarkerGlyph,
  seriesMarkerShape,
  seriesStrokeDash,
} from "./chartGeometry";
import { computeNiceTicks, toneColorVar, toneSemanticKind, type ChartTone } from "./chartUtils";

export interface ChartThreshold {
  x?: number;
  y?: number;
  label: string;
  tone?: ChartTone;
}

export interface MultiSeriesChartProps {
  series: LineSeries[];
  xLabel?: string;
  yLabel?: string;
  ySecondaryLabel?: string;
  xScale?: "linear" | "log";
  yScale?: "linear" | "log";
  xFormat?: (value: number) => string;
  yFormat?: (value: number) => string;
  ySecondaryFormat?: (value: number) => string;
  thresholds?: ChartThreshold[];
  ariaLabel?: string;
  height?: number;
}

const defaultNumFmt = (v: number): string =>
  Math.abs(v) >= 1000
    ? `${(v / 1000).toFixed(1)}k`
    : Number.isInteger(v)
      ? String(v)
      : v.toFixed(2);

/** Hand-drawn multi-series line, step, and area chart with optional CI bands, dual Y axes, and keyboard crosshair. */
export function MultiSeriesChart({
  series,
  xLabel,
  yLabel,
  ySecondaryLabel,
  xScale = "linear",
  yScale = "linear",
  xFormat = defaultNumFmt,
  yFormat = defaultNumFmt,
  ySecondaryFormat = defaultNumFmt,
  thresholds = [],
  ariaLabel = "Multi-series chart",
  height = 290,
}: MultiSeriesChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(wrapRef, 560);
  const reducedMotion = useReducedMotion();
  const ui = useAnalyticsUi();
  const baseId = useId().replace(/:/g, "");
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const hasSecondary = useMemo(() => series.some((s) => s.secondaryAxis), [series]);
  const useDirectLabels = width >= 520 && !hasSecondary;

  const padLeft = width < 420 ? 44 : 54;
  const padRight = hasSecondary ? (width < 440 ? 46 : 56) : useDirectLabels ? 116 : 16;
  const padTop = thresholds.some((t) => t.x !== undefined) ? 38 : 24;
  const padBottom = xLabel ? 44 : 30;
  const plotW = Math.max(120, width - padLeft - padRight);
  const plotH = Math.max(120, height - padTop - padBottom);

  const geom = useMemo(() => {
    const allPts = series.flatMap((s) => s.points);
    if (allPts.length === 0) return null;

    const xVals = allPts.map((p) => p.x);
    const xMinRaw = Math.min(
      ...xVals,
      ...thresholds.flatMap((t) => (t.x !== undefined ? [t.x] : [])),
    );
    const xMaxRaw = Math.max(
      ...xVals,
      ...thresholds.flatMap((t) => (t.x !== undefined ? [t.x] : [])),
    );
    const xTicks =
      xScale === "log"
        ? computeLogTicks(xMinRaw, xMaxRaw)
        : computeNiceTicks(
            xMinRaw,
            xMaxRaw === xMinRaw ? xMinRaw + 1 : xMaxRaw,
            width < 440 ? 4 : 6,
          );
    const xMin = xTicks[0];
    const xMax = xTicks[xTicks.length - 1];

    const xToPx = (x: number) => {
      if (xScale === "log") {
        const lMin = Math.log10(Math.max(1e-6, xMin));
        const lMax = Math.log10(Math.max(1e-6, xMax));
        const ratio = (Math.log10(Math.max(1e-6, x)) - lMin) / Math.max(1e-9, lMax - lMin);
        return padLeft + ratio * plotW;
      }
      return padLeft + ((x - xMin) / Math.max(1e-9, xMax - xMin)) * plotW;
    };

    const primarySeries = series.filter((s) => !s.secondaryAxis);
    const primaryVals = (primarySeries.length > 0 ? primarySeries : series).flatMap((s) =>
      s.points.flatMap((p) => {
        const vals = [p.y];
        if (p.ciLow !== undefined) vals.push(p.ciLow);
        if (p.ciHigh !== undefined) vals.push(p.ciHigh);
        return vals;
      }),
    );
    for (const t of thresholds) {
      if (t.y !== undefined) primaryVals.push(t.y);
    }
    const includeZeroPrimary = primarySeries.some((s) => s.kind === "area");
    const y1MinRaw = includeZeroPrimary ? Math.min(0, ...primaryVals) : Math.min(...primaryVals);
    const y1MaxRaw = Math.max(...primaryVals);
    const y1Ticks =
      yScale === "log"
        ? computeLogTicks(Math.min(...primaryVals), y1MaxRaw)
        : computeNiceTicks(y1MinRaw, y1MaxRaw === y1MinRaw ? y1MinRaw + 1 : y1MaxRaw, 5);
    const y1Min = y1Ticks[0];
    const y1Max = y1Ticks[y1Ticks.length - 1];

    const makeYToPx = (minV: number, maxV: number) => (y: number) => {
      if (yScale === "log") {
        const lMin = Math.log10(Math.max(1e-6, minV));
        const lMax = Math.log10(Math.max(1e-6, maxV));
        const ratio = (Math.log10(Math.max(1e-6, y)) - lMin) / Math.max(1e-9, lMax - lMin);
        return padTop + plotH - ratio * plotH;
      }
      return padTop + plotH - ((y - minV) / Math.max(1e-9, maxV - minV)) * plotH;
    };

    const y1ToPx = makeYToPx(y1Min, y1Max);
    let y2Ticks: number[] = [];
    let y2ToPx = y1ToPx;

    if (hasSecondary) {
      const secVals = series
        .filter((s) => s.secondaryAxis)
        .flatMap((s) =>
          s.points.flatMap((p) => {
            const vals = [p.y];
            if (p.ciLow !== undefined) vals.push(p.ciLow);
            if (p.ciHigh !== undefined) vals.push(p.ciHigh);
            return vals;
          }),
        );
      const y2MinRaw = secVals.length > 0 ? Math.min(...secVals) : 0;
      const y2MaxRaw = secVals.length > 0 ? Math.max(...secVals) : 1;
      y2Ticks = computeNiceTicks(
        y2MinRaw > 0 ? 0 : y2MinRaw,
        y2MaxRaw === y2MinRaw ? y2MinRaw + 1 : y2MaxRaw,
        5,
      );
      y2ToPx = makeYToPx(y2Ticks[0], y2Ticks[y2Ticks.length - 1]);
    }

    const xStops = Array.from(new Set(allPts.map((p) => p.x))).sort((a, b) => a - b);
    const baselineY = padTop + plotH;

    const prepared = series.map((s, idx) => {
      const yFn = s.secondaryAxis ? y2ToPx : y1ToPx;
      const pts = [...s.points].sort((a, b) => a.x - b.x);
      const coords = pts.map((p) => ({ x: xToPx(p.x), y: yFn(p.y), point: p }));
      const pathParts = coords.map((c, i) => {
        if (i === 0) return `M ${c.x.toFixed(1)} ${c.y.toFixed(1)}`;
        if (s.kind === "step") {
          return `H ${c.x.toFixed(1)} V ${c.y.toFixed(1)}`;
        }
        return `L ${c.x.toFixed(1)} ${c.y.toFixed(1)}`;
      });
      const linePath = pathParts.join(" ");
      const areaPath =
        s.kind === "area" && coords.length > 1
          ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${coords[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`
          : null;

      const ciPts = coords.filter(
        (c) => c.point.ciLow !== undefined && c.point.ciHigh !== undefined,
      );
      const ciBandPoints =
        ciPts.length >= 2
          ? [
              ...ciPts.map((c) => `${c.x.toFixed(1)},${yFn(c.point.ciHigh!).toFixed(1)}`),
              ...[...ciPts]
                .reverse()
                .map((c) => `${c.x.toFixed(1)},${yFn(c.point.ciLow!).toFixed(1)}`),
            ].join(" ")
          : null;

      return {
        series: s,
        idx,
        color: toneColorVar(s.tone),
        dash: seriesStrokeDash(idx, s.dashed),
        shape: seriesMarkerShape(idx),
        coords,
        linePath,
        areaPath,
        ciBandPoints,
        endY: coords.length > 0 ? coords[coords.length - 1].y : baselineY,
      };
    });

    const endLabels = deconflictVerticalPositions(
      prepared.filter((p) => p.coords.length > 0).map((p) => ({ id: p.series.id, y: p.endY })),
      15,
      padTop + 8,
      padTop + plotH - 8,
    );

    return {
      xTicks,
      y1Ticks,
      y2Ticks,
      xToPx,
      y1ToPx,
      y2ToPx,
      xStops,
      prepared,
      endLabels,
    };
  }, [series, thresholds, xScale, yScale, width, plotW, plotH, padLeft, padTop, hasSecondary]);

  if (!geom) return null;

  const activeX = activeIdx !== null ? geom.xStops[activeIdx] : null;
  const activePx = activeX !== null ? geom.xToPx(activeX) : null;

  const handleMouseMove = (e: MouseEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || geom.xStops.length === 0) return;
    const relX = padLeft + ((e.clientX - rect.left) / rect.width) * plotW;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < geom.xStops.length; i++) {
      const dist = Math.abs(geom.xToPx(geom.xStops[i]) - relX);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    setActiveIdx(bestIdx);
  };

  const handleKeyDown = (e: KeyboardEvent<SVGRectElement>) => {
    if (geom.xStops.length === 0) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      setActiveIdx((prev) => (prev === null ? 0 : Math.min(geom.xStops.length - 1, prev + 1)));
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setActiveIdx((prev) => (prev === null ? geom.xStops.length - 1 : Math.max(0, prev - 1)));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIdx(geom.xStops.length - 1);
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
        className={styles.svg}
        height={height}
        width={width}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ariaLabel}
      >
        <defs>
          {geom.prepared.map((p) => (
            <linearGradient
              key={p.series.id}
              id={`${baseId}-area-${p.idx}`}
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              <stop offset="0%" stopColor={p.color} stopOpacity="0.28" />
              <stop offset="100%" stopColor={p.color} stopOpacity="0.02" />
            </linearGradient>
          ))}
        </defs>

        {yLabel && (
          <text className={styles.axisUnit} x={padLeft} y={13} textAnchor="start">
            {yLabel}
          </text>
        )}
        {hasSecondary && ySecondaryLabel && (
          <text className={styles.axisUnit} x={padLeft + plotW} y={13} textAnchor="end">
            {ySecondaryLabel}
          </text>
        )}

        {geom.y1Ticks.map((tick) => {
          const py = geom.y1ToPx(tick);
          return (
            <g key={`y1-${tick}`}>
              <line className={styles.gridLine} x1={padLeft} x2={padLeft + plotW} y1={py} y2={py} />
              <text className={styles.axisTick} x={padLeft - 6} y={py + 3} textAnchor="end">
                {yFormat(tick)}
              </text>
            </g>
          );
        })}

        {hasSecondary &&
          geom.y2Ticks.map((tick) => {
            const py = geom.y2ToPx(tick);
            return (
              <text
                key={`y2-${tick}`}
                className={styles.axisTick}
                x={padLeft + plotW + 6}
                y={py + 3}
                textAnchor="start"
              >
                {ySecondaryFormat(tick)}
              </text>
            );
          })}

        {geom.xTicks.map((tick) => {
          const px = geom.xToPx(tick);
          return (
            <g key={`x-${tick}`}>
              <line
                className={styles.gridLine}
                x1={px}
                x2={px}
                y1={padTop}
                y2={padTop + plotH}
                strokeOpacity="0.45"
              />
              <text className={styles.axisTick} x={px} y={padTop + plotH + 15} textAnchor="middle">
                {xFormat(tick)}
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

        {ui.showAnnotations &&
          thresholds.map((t, idx) => {
            const color = toneColorVar(t.tone ?? "amber");
            if (t.x !== undefined) {
              const px = geom.xToPx(t.x);
              return (
                <g key={`tx-${idx}`}>
                  <line
                    className={styles.baselineLine}
                    stroke={color}
                    x1={px}
                    x2={px}
                    y1={padTop}
                    y2={padTop + plotH}
                  />
                  <text
                    className={styles.statusTag}
                    fill={color}
                    x={Math.min(padLeft + plotW - 4, px + 4)}
                    y={23 + (idx % 2) * 11}
                  >
                    {t.label}
                  </text>
                </g>
              );
            }
            if (t.y !== undefined) {
              const py = geom.y1ToPx(t.y);
              return (
                <g key={`ty-${idx}`}>
                  <line
                    className={styles.baselineLine}
                    stroke={color}
                    x1={padLeft}
                    x2={padLeft + plotW}
                    y1={py}
                    y2={py}
                  />
                  <text
                    className={styles.statusTag}
                    fill={color}
                    x={padLeft + plotW - 4}
                    y={py - 4}
                    textAnchor="end"
                  >
                    {t.label}
                  </text>
                </g>
              );
            }
            return null;
          })}

        {geom.prepared.map((p) => {
          const isLit = matchesAnalyticsHighlight(ui.highlightedKey, [p.series.id, p.series.label]);
          return (
            <g
              key={p.series.id}
              opacity={isLit ? 1 : 0.25}
              style={{
                transition: reducedMotion
                  ? "none"
                  : "opacity var(--duration-tap) var(--ease-out-expo)",
              }}
              onMouseEnter={() => setAnalyticsHighlight(p.series.label)}
              onMouseLeave={() => setAnalyticsHighlight(null)}
            >
              {ui.showCi && p.ciBandPoints && (
                <polygon fill={p.color} fillOpacity="0.14" points={p.ciBandPoints} />
              )}
              {p.areaPath && <path d={p.areaPath} fill={`url(#${baseId}-area-${p.idx})`} />}
              <path
                d={p.linePath}
                fill="none"
                stroke={p.color}
                strokeDasharray={p.dash}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2.1}
              />
              {p.coords.map((c, ptIdx) => {
                const isActive = activeX !== null && Math.abs(c.point.x - activeX) < 1e-9;
                if (p.coords.length > 26 && !isActive && ptIdx !== p.coords.length - 1) return null;
                return (
                  <g key={`${p.series.id}-${ptIdx}`}>
                    {renderMarkerGlyph({
                      shape: p.shape,
                      cx: c.x,
                      cy: c.y,
                      r: isActive ? 4.6 : 2.9,
                      fill: p.color,
                    })}
                  </g>
                );
              })}
              {useDirectLabels && p.coords.length > 0 && (
                <text
                  className={styles.directLabel}
                  fill={p.color}
                  x={Math.min(width - 6, p.coords[p.coords.length - 1].x + 8)}
                  y={(geom.endLabels.get(p.series.id) ?? p.endY) + 3}
                >
                  {p.series.label}
                </text>
              )}
            </g>
          );
        })}

        {activePx !== null && (
          <line
            className={styles.crosshair}
            x1={activePx}
            x2={activePx}
            y1={padTop}
            y2={padTop + plotH}
          />
        )}

        <rect
          aria-label={`${ariaLabel}: use Left and Right arrow keys to inspect values`}
          aria-roledescription="interactive chart"
          className={styles.focusTarget}
          fill="transparent"
          height={plotH}
          onBlur={() => setActiveIdx(null)}
          onKeyDown={handleKeyDown}
          onMouseLeave={() => setActiveIdx(null)}
          onMouseMove={handleMouseMove}
          role="application"
          rx={4}
          tabIndex={0}
          width={plotW}
          x={padLeft}
          y={padTop}
        />
      </svg>

      {!useDirectLabels && (
        <div className={styles.legendRow} role="list">
          {geom.prepared.map((p) => {
            const isLit = matchesAnalyticsHighlight(ui.highlightedKey, [
              p.series.id,
              p.series.label,
            ]);
            return (
              <span
                key={p.series.id}
                className={styles.legendItem}
                onMouseEnter={() => setAnalyticsHighlight(p.series.label)}
                onMouseLeave={() => setAnalyticsHighlight(null)}
                role="listitem"
                style={{ opacity: isLit ? 1 : 0.35 }}
              >
                <span style={{ color: p.color }}>
                  <SemanticShape kind={toneSemanticKind(p.series.tone)} size={12} />
                </span>
                <span>{p.series.label}</span>
              </span>
            );
          })}
        </div>
      )}

      {activeX !== null && activePx !== null && (
        <div
          className={styles.tooltip}
          role="status"
          style={{
            left: `${Math.max(8, Math.min(Math.max(8, width - 205), activePx + 10))}px`,
            top: `${padTop + 6}px`,
          }}
        >
          <strong>{xFormat(activeX)}</strong>
          {geom.prepared.map((p) => {
            const match = p.coords.find((c) => Math.abs(c.point.x - activeX) < 1e-9);
            if (!match) return null;
            const fmt = p.series.secondaryAxis ? ySecondaryFormat : yFormat;
            const ciText =
              match.point.ciLow !== undefined && match.point.ciHigh !== undefined
                ? ` [${fmt(match.point.ciLow)}, ${fmt(match.point.ciHigh)}]`
                : "";
            const secText =
              match.point.secondaryY !== undefined
                ? ` · ${ySecondaryFormat(match.point.secondaryY)}`
                : "";
            return (
              <div key={p.series.id} style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span style={{ color: p.color }}>
                  <SemanticShape kind={toneSemanticKind(p.series.tone)} size={10} />
                </span>
                <span>
                  {p.series.label}: {fmt(match.point.y)}
                  {ciText}
                  {secText}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
