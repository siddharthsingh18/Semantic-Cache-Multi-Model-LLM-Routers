import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  matchesAnalyticsHighlight,
  setAnalyticsHighlight,
  useAnalyticsUi,
} from "../../features/analytics/analyticsStore";
import type { ScatterPoint } from "../../features/analytics/selectors";
import { useContainerWidth } from "../../lib/useContainerWidth";
import { useReducedMotion } from "../../lib/useMediaQuery";
import { SemanticShape } from "../SemanticShape";
import styles from "./AnalyticsCharts.module.css";
import { computeLogTicks, renderMarkerGlyph, type MarkerShape } from "./chartGeometry";
import { computeNiceTicks, toneColorVar, toneSemanticKind, type ChartTone } from "./chartUtils";

export interface ScatterQuadrant {
  x: number;
  y: number;
  bestCorner?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  bestLabel?: string;
}

export interface ScatterFrontierProps {
  points: ScatterPoint[];
  frontier?: ScatterPoint[];
  quadrant?: ScatterQuadrant;
  xScale?: "linear" | "log";
  xLabel?: string;
  yLabel?: string;
  xFormat?: (v: number) => string;
  yFormat?: (v: number) => string;
  ariaLabel?: string;
  height?: number;
}

const defaultFmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2));

const TONE_SHAPE: Record<ChartTone, MarkerShape> = {
  teal: "diamond",
  violet: "circle",
  indigo: "square",
  amber: "triangle",
  rose: "diamond",
  neutral: "circle",
};

interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function boxesOverlap(a: LabelBox, b: LabelBox): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function placeScatterLabels(
  placedPoints: { id: string; label: string; px: number; py: number; r: number }[],
  bounds: { left: number; top: number; right: number; bottom: number },
): Map<string, { x: number; y: number; anchor: "start" | "end" }> {
  const occupied: LabelBox[] = placedPoints.map((p) => ({
    x: p.px - p.r - 2,
    y: p.py - p.r - 2,
    w: (p.r + 2) * 2,
    h: (p.r + 2) * 2,
  }));
  const result = new Map<string, { x: number; y: number; anchor: "start" | "end" }>();
  for (const pt of placedPoints) {
    const estW = Math.min(130, pt.label.length * 6.2 + 6);
    const estH = 13;
    const candidates: { x: number; y: number; anchor: "start" | "end"; box: LabelBox }[] = [
      {
        x: pt.px + pt.r + 6,
        y: pt.py - 4,
        anchor: "start",
        box: { x: pt.px + pt.r + 6, y: pt.py - estH, w: estW, h: estH },
      },
      {
        x: pt.px + pt.r + 6,
        y: pt.py + 12,
        anchor: "start",
        box: { x: pt.px + pt.r + 6, y: pt.py + 2, w: estW, h: estH },
      },
      {
        x: pt.px - pt.r - 6,
        y: pt.py - 4,
        anchor: "end",
        box: { x: pt.px - pt.r - 6 - estW, y: pt.py - estH, w: estW, h: estH },
      },
      {
        x: pt.px - pt.r - 6,
        y: pt.py + 12,
        anchor: "end",
        box: { x: pt.px - pt.r - 6 - estW, y: pt.py + 2, w: estW, h: estH },
      },
    ];
    for (const c of candidates) {
      const fits =
        c.box.x >= bounds.left &&
        c.box.x + c.box.w <= bounds.right &&
        c.box.y >= bounds.top &&
        c.box.y + c.box.h <= bounds.bottom;
      if (fits && !occupied.some((o) => boxesOverlap(c.box, o))) {
        occupied.push(c.box);
        result.set(pt.id, { x: c.x, y: c.y, anchor: c.anchor });
        break;
      }
    }
  }
  return result;
}

/** Scatter or bubble plot supporting 2D CI crosshairs, Pareto frontier curve, quadrant highlight, and non-overlapping labels. */
export function ScatterFrontier({
  points,
  frontier = [],
  quadrant,
  xScale = "linear",
  xLabel,
  yLabel,
  xFormat = defaultFmt,
  yFormat = defaultFmt,
  ariaLabel = "Scatter frontier chart",
  height = 300,
}: ScatterFrontierProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(wrapRef, 560);
  const reducedMotion = useReducedMotion();
  const ui = useAnalyticsUi();
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const padLeft = width < 420 ? 44 : 56;
  const padRight = 18;
  const padTop = 24;
  const padBottom = xLabel ? 44 : 30;
  const plotW = Math.max(120, width - padLeft - padRight);
  const plotH = Math.max(120, height - padTop - padBottom);

  const geom = useMemo(() => {
    if (points.length === 0) return null;
    const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
    const xVals = sorted.flatMap((p) => (p.xCi ? [p.x, p.xCi[0], p.xCi[1]] : [p.x]));
    const yVals = sorted.flatMap((p) => (p.yCi ? [p.y, p.yCi[0], p.yCi[1]] : [p.y]));
    if (quadrant) {
      xVals.push(quadrant.x);
      yVals.push(quadrant.y);
    }
    const xTicks =
      xScale === "log"
        ? computeLogTicks(Math.min(...xVals), Math.max(...xVals))
        : computeNiceTicks(Math.min(...xVals), Math.max(...xVals), width < 420 ? 4 : 5);
    const yTicks = computeNiceTicks(Math.min(...yVals), Math.max(...yVals), 5);
    const xMin = xTicks[0];
    const xMax = xTicks[xTicks.length - 1];
    const yMin = yTicks[0];
    const yMax = yTicks[yTicks.length - 1];

    const xToPx = (v: number) => {
      if (xScale === "log") {
        const lMin = Math.log10(Math.max(1e-6, xMin));
        const lMax = Math.log10(Math.max(1e-6, xMax));
        return (
          padLeft + ((Math.log10(Math.max(1e-6, v)) - lMin) / Math.max(1e-9, lMax - lMin)) * plotW
        );
      }
      return padLeft + ((v - xMin) / Math.max(1e-9, xMax - xMin)) * plotW;
    };
    const yToPx = (v: number) =>
      padTop + plotH - ((v - yMin) / Math.max(1e-9, yMax - yMin)) * plotH;

    const placed = sorted.map((p) => ({
      point: p,
      px: xToPx(p.x),
      py: yToPx(p.y),
      r: Math.max(4, Math.min(14, p.radius ?? 5.5)),
      color: toneColorVar(p.tone),
      shape: TONE_SHAPE[p.tone],
    }));

    const labelPositions = placeScatterLabels(
      placed
        .filter((p) => !p.point.hollow)
        .map((p) => ({ id: p.point.id, label: p.point.label, px: p.px, py: p.py, r: p.r })),
      {
        left: padLeft + 2,
        top: padTop + 2,
        right: padLeft + plotW - 2,
        bottom: padTop + plotH - 2,
      },
    );

    const frontierSorted = [...frontier].sort((a, b) => a.x - b.x);
    const frontierPts = frontierSorted
      .map((p) => `${xToPx(p.x).toFixed(1)},${yToPx(p.y).toFixed(1)}`)
      .join(" ");

    return { sorted, placed, labelPositions, frontierPts, xTicks, yTicks, xToPx, yToPx };
  }, [points, frontier, quadrant, xScale, width, plotW, plotH, padLeft, padTop]);

  if (!geom) return null;

  const active = activeIdx !== null ? geom.placed[activeIdx] : null;

  const handleKeyDown = (e: KeyboardEvent<SVGRectElement>) => {
    const n = geom.placed.length;
    if (n === 0) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      setActiveIdx((prev) => (prev === null ? 0 : Math.min(n - 1, prev + 1)));
    } else if (e.key === "ArrowLeft") {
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

  let quadRect: { x: number; y: number; w: number; h: number } | null = null;
  if (quadrant) {
    const qx = geom.xToPx(quadrant.x);
    const qy = geom.yToPx(quadrant.y);
    const corner = quadrant.bestCorner ?? "top-left";
    const isLeft = corner.endsWith("left");
    const isTop = corner.startsWith("top");
    quadRect = {
      x: isLeft ? padLeft : qx,
      y: isTop ? padTop : qy,
      w: isLeft ? Math.max(0, qx - padLeft) : Math.max(0, padLeft + plotW - qx),
      h: isTop ? Math.max(0, qy - padTop) : Math.max(0, padTop + plotH - qy),
    };
  }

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
        {yLabel && (
          <text className={styles.axisUnit} x={padLeft} y={13} textAnchor="start">
            {yLabel}
          </text>
        )}

        {ui.showAnnotations && quadrant && quadRect && (
          <g>
            <rect
              x={quadRect.x}
              y={quadRect.y}
              width={quadRect.w}
              height={quadRect.h}
              fill="var(--color-tier-cache)"
              fillOpacity="0.06"
            />
            <line
              className={styles.baselineLine}
              x1={geom.xToPx(quadrant.x)}
              x2={geom.xToPx(quadrant.x)}
              y1={padTop}
              y2={padTop + plotH}
            />
            <line
              className={styles.baselineLine}
              x1={padLeft}
              x2={padLeft + plotW}
              y1={geom.yToPx(quadrant.y)}
              y2={geom.yToPx(quadrant.y)}
            />
            {quadrant.bestLabel && (
              <text
                className={styles.statusTag}
                fill="var(--color-tier-cache)"
                x={quadRect.x + 6}
                y={quadRect.y + 13}
              >
                {quadrant.bestLabel}
              </text>
            )}
          </g>
        )}

        {geom.yTicks.map((t) => {
          const py = geom.yToPx(t);
          return (
            <g key={`y-${t}`}>
              <line className={styles.gridLine} x1={padLeft} x2={padLeft + plotW} y1={py} y2={py} />
              <text className={styles.axisTick} x={padLeft - 6} y={py + 3} textAnchor="end">
                {yFormat(t)}
              </text>
            </g>
          );
        })}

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
                {xFormat(t)}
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

        {geom.frontierPts && frontier.length >= 2 && (
          <polyline
            fill="none"
            points={geom.frontierPts}
            stroke="var(--color-tier-cache)"
            strokeDasharray="5 3"
            strokeWidth={1.8}
          />
        )}

        {active && (
          <g>
            <line
              className={styles.crosshair}
              x1={active.px}
              x2={active.px}
              y1={padTop}
              y2={padTop + plotH}
            />
            <line
              className={styles.crosshair}
              x1={padLeft}
              x2={padLeft + plotW}
              y1={active.py}
              y2={active.py}
            />
          </g>
        )}

        <rect
          aria-label={`${ariaLabel}: use Left and Right arrow keys to step through points`}
          aria-roledescription="interactive chart"
          className={styles.focusTarget}
          fill="transparent"
          height={plotH}
          onBlur={() => setActiveIdx(null)}
          onKeyDown={handleKeyDown}
          role="application"
          rx={4}
          tabIndex={0}
          width={plotW}
          x={padLeft}
          y={padTop}
        />

        {geom.placed.map((item, idx) => {
          const isActive = activeIdx === idx;
          const isHighlighted = matchesAnalyticsHighlight(ui.highlightedKey, [
            item.point.id,
            item.point.label,
          ]);
          const labelPos = geom.labelPositions.get(item.point.id);
          return (
            <g
              key={item.point.id}
              opacity={isHighlighted ? 1 : 0.26}
              style={{
                transition: reducedMotion
                  ? "none"
                  : "opacity var(--duration-tap) var(--ease-out-expo)",
              }}
              onMouseEnter={() => {
                setActiveIdx(idx);
                setAnalyticsHighlight(item.point.label);
              }}
              onMouseLeave={() => {
                setActiveIdx((prev) => (prev === idx ? null : prev));
                setAnalyticsHighlight(null);
              }}
            >
              {ui.showCi && item.point.xCi && (
                <g stroke={item.color} strokeOpacity="0.65" strokeWidth={1.4}>
                  <line
                    x1={geom.xToPx(item.point.xCi[0])}
                    x2={geom.xToPx(item.point.xCi[1])}
                    y1={item.py}
                    y2={item.py}
                  />
                  <line
                    x1={geom.xToPx(item.point.xCi[0])}
                    x2={geom.xToPx(item.point.xCi[0])}
                    y1={item.py - 3.5}
                    y2={item.py + 3.5}
                  />
                  <line
                    x1={geom.xToPx(item.point.xCi[1])}
                    x2={geom.xToPx(item.point.xCi[1])}
                    y1={item.py - 3.5}
                    y2={item.py + 3.5}
                  />
                </g>
              )}
              {ui.showCi && item.point.yCi && (
                <g stroke={item.color} strokeOpacity="0.65" strokeWidth={1.4}>
                  <line
                    x1={item.px}
                    x2={item.px}
                    y1={geom.yToPx(item.point.yCi[0])}
                    y2={geom.yToPx(item.point.yCi[1])}
                  />
                  <line
                    x1={item.px - 3.5}
                    x2={item.px + 3.5}
                    y1={geom.yToPx(item.point.yCi[0])}
                    y2={geom.yToPx(item.point.yCi[0])}
                  />
                  <line
                    x1={item.px - 3.5}
                    x2={item.px + 3.5}
                    y1={geom.yToPx(item.point.yCi[1])}
                    y2={geom.yToPx(item.point.yCi[1])}
                  />
                </g>
              )}
              {item.point.hollow ? (
                <circle
                  cx={item.px}
                  cy={item.py}
                  fill="var(--color-bg-base)"
                  r={isActive ? item.r + 1.5 : item.r}
                  stroke={item.color}
                  strokeWidth={2}
                />
              ) : (
                renderMarkerGlyph({
                  shape: item.shape,
                  cx: item.px,
                  cy: item.py,
                  r: isActive ? item.r + 2 : item.r,
                  fill: item.color,
                  fillOpacity: 0.9,
                })
              )}
              {labelPos && (
                <text
                  className={styles.directLabel}
                  textAnchor={labelPos.anchor}
                  x={labelPos.x}
                  y={labelPos.y}
                >
                  {item.point.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {active && (
        <div
          className={styles.tooltip}
          role="status"
          style={{
            left: `${Math.max(8, Math.min(Math.max(8, width - 210), active.px + 10))}px`,
            top: `${Math.max(8, Math.min(height - 76, active.py - 18))}px`,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <span style={{ color: active.color }}>
              <SemanticShape kind={toneSemanticKind(active.point.tone)} size={11} />
            </span>
            <strong>{active.point.label}</strong>
          </div>
          <div>
            {xLabel ?? "X"}: {xFormat(active.point.x)} · {yLabel ?? "Y"}: {yFormat(active.point.y)}
          </div>
          {active.point.note && (
            <div style={{ color: "var(--color-text-muted)" }}>{active.point.note}</div>
          )}
        </div>
      )}
    </div>
  );
}
