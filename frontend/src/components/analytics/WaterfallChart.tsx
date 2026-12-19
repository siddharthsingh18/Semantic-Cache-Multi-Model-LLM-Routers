import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { WaterfallStep } from "../../features/analytics/selectors";
import { useContainerWidth } from "../../lib/useContainerWidth";
import { useReducedMotion } from "../../lib/useMediaQuery";
import { SemanticShape } from "../SemanticShape";
import styles from "./AnalyticsCharts.module.css";
import { computeNiceTicks, toneColorVar, toneSemanticKind } from "./chartUtils";

export interface WaterfallChartProps {
  steps: WaterfallStep[];
  yLabel?: string;
  valueFormat?: (v: number) => string;
  ariaLabel?: string;
  height?: number;
}

const defaultFmt = (v: number) =>
  Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(2);

/** Cumulative waterfall chart connecting start, intermediate +/- deltas, and total bars with dashed bridges. */
export function WaterfallChart({
  steps,
  yLabel,
  valueFormat = defaultFmt,
  ariaLabel = "Waterfall chart",
  height = 285,
}: WaterfallChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(wrapRef, 560);
  const reducedMotion = useReducedMotion();
  const baseId = useId().replace(/:/g, "");
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const rotateLabels = width < 460 && steps.length > 3;
  const padLeft = width < 420 ? 44 : 56;
  const padRight = 16;
  const padTop = 26;
  const padBottom = rotateLabels ? 56 : 36;
  const plotW = Math.max(120, width - padLeft - padRight);
  const plotH = Math.max(120, height - padTop - padBottom);

  const geom = useMemo(() => {
    if (steps.length === 0) return null;
    let running = 0;
    const bars = steps.map((step) => {
      let from = running;
      let to = running;
      if (step.kind === "start") {
        from = 0;
        to = step.delta;
        running = to;
      } else if (step.kind === "total") {
        from = 0;
        to = step.delta !== 0 || running === 0 ? step.delta : running;
        running = to;
      } else {
        from = running;
        to = running + step.delta;
        running = to;
      }
      return { step, from, to, endVal: to };
    });

    const allVals = bars.flatMap((b) => [b.from, b.to, 0]);
    const yTicks = computeNiceTicks(Math.min(...allVals), Math.max(...allVals), 5);
    const yMin = yTicks[0];
    const yMax = yTicks[yTicks.length - 1];
    const yToPx = (v: number) =>
      padTop + plotH - ((v - yMin) / Math.max(1e-9, yMax - yMin)) * plotH;

    const slotW = plotW / bars.length;
    const barW = Math.max(18, Math.min(54, slotW * 0.58));

    const placed = bars.map((b, idx) => {
      const cx = padLeft + slotW * idx + slotW / 2;
      const yA = yToPx(b.from);
      const yB = yToPx(b.to);
      const topPx = Math.min(yA, yB);
      const rectH = Math.max(2, Math.abs(yB - yA));
      return {
        ...b,
        idx,
        cx,
        x: cx - barW / 2,
        barW,
        topPx,
        rectH,
        endY: yToPx(b.endVal),
        color: toneColorVar(b.step.tone),
      };
    });

    return { placed, yTicks, yToPx };
  }, [steps, padLeft, padTop, plotW, plotH]);

  if (!geom) return null;

  const active = activeIdx !== null ? geom.placed[activeIdx] : null;

  const handleKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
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

  return (
    <div
      ref={wrapRef}
      className={styles.svgWrap}
      data-reduced-motion={reducedMotion ? "true" : undefined}
    >
      <svg
        aria-label={`${ariaLabel}: use Left and Right arrow keys to inspect stages`}
        className={`${styles.svg} ${styles.focusTarget}`}
        height={height}
        onBlur={() => setActiveIdx(null)}
        onKeyDown={handleKeyDown}
        role="img"
        tabIndex={0}
        viewBox={`0 0 ${width} ${height}`}
        width={width}
      >
        <defs>
          <pattern
            id={`${baseId}-neg`}
            width="6"
            height="6"
            patternTransform="rotate(45)"
            patternUnits="userSpaceOnUse"
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="6"
              stroke="var(--color-bg-base)"
              strokeOpacity="0.4"
              strokeWidth="2"
            />
          </pattern>
        </defs>

        {yLabel && (
          <text className={styles.axisUnit} x={padLeft} y={13} textAnchor="start">
            {yLabel}
          </text>
        )}

        {geom.yTicks.map((t) => {
          const py = geom.yToPx(t);
          return (
            <g key={`y-${t}`}>
              <line className={styles.gridLine} x1={padLeft} x2={padLeft + plotW} y1={py} y2={py} />
              <text className={styles.axisTick} x={padLeft - 6} y={py + 3} textAnchor="end">
                {valueFormat(t)}
              </text>
            </g>
          );
        })}

        {geom.placed.map((b, idx) => {
          const prev = idx > 0 ? geom.placed[idx - 1] : null;
          const isNegDelta = b.step.kind === "delta" && b.step.delta < 0;
          const labelPrefix = b.step.kind === "delta" && b.step.delta > 0 ? "+" : "";
          const valueLabel = `${labelPrefix}${valueFormat(b.step.kind === "total" ? b.to : b.step.delta)}`;
          const isActive = activeIdx === idx;
          return (
            <g
              key={`${b.step.label}-${idx}`}
              onMouseEnter={() => setActiveIdx(idx)}
              onMouseLeave={() => setActiveIdx((prevIdx) => (prevIdx === idx ? null : prevIdx))}
            >
              {prev && (
                <line
                  className={styles.baselineLine}
                  x1={prev.x + prev.barW}
                  x2={b.x}
                  y1={prev.endY}
                  y2={prev.endY}
                />
              )}
              <rect
                x={b.x}
                y={b.topPx}
                width={b.barW}
                height={b.rectH}
                rx={4}
                fill={b.color}
                fillOpacity={isActive ? 0.96 : 0.8}
                stroke={isActive ? "var(--color-text-primary)" : b.color}
                strokeWidth={isActive ? 1.5 : 1}
              />
              {isNegDelta && (
                <rect
                  x={b.x}
                  y={b.topPx}
                  width={b.barW}
                  height={b.rectH}
                  rx={4}
                  fill={`url(#${baseId}-neg)`}
                />
              )}
              <text
                className={styles.directLabel}
                textAnchor="middle"
                x={b.cx}
                y={Math.max(12, b.topPx - 6)}
              >
                {valueLabel}
              </text>
              <text
                className={styles.axisTick}
                textAnchor={rotateLabels ? "end" : "middle"}
                transform={
                  rotateLabels
                    ? `translate(${b.cx}, ${padTop + plotH + 12}) rotate(-24)`
                    : undefined
                }
                x={rotateLabels ? 0 : b.cx}
                y={rotateLabels ? 0 : padTop + plotH + 16}
              >
                {b.step.label}
              </text>
            </g>
          );
        })}
      </svg>

      {active && (
        <div
          className={styles.tooltip}
          role="status"
          style={{
            left: `${Math.max(8, Math.min(Math.max(8, width - 195), active.cx - 80))}px`,
            top: `${padTop}px`,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <span style={{ color: active.color }}>
              <SemanticShape kind={toneSemanticKind(active.step.tone)} size={11} />
            </span>
            <strong>{active.step.label}</strong>
          </div>
          <div>
            {active.step.kind === "delta"
              ? "Change"
              : active.step.kind === "start"
                ? "Baseline"
                : "Total"}
            : {active.step.kind === "delta" && active.step.delta > 0 ? "+" : ""}
            {valueFormat(active.step.kind === "total" ? active.to : active.step.delta)}
          </div>
          <div style={{ color: "var(--color-text-muted)" }}>
            Cumulative: {valueFormat(active.endVal)}
          </div>
        </div>
      )}
    </div>
  );
}
