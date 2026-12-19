import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { StackedBin } from "../../features/analytics/selectors";
import { useContainerWidth } from "../../lib/useContainerWidth";
import { useReducedMotion } from "../../lib/useMediaQuery";
import { SemanticShape } from "../SemanticShape";
import styles from "./AnalyticsCharts.module.css";
import { computeNiceTicks, toneColorVar, toneSemanticKind, type ChartTone } from "./chartUtils";

export interface DistributionThreshold {
  binLabel?: string;
  binIndex?: number;
  label: string;
  tone?: ChartTone;
}

export interface StackedDistributionProps {
  bins: StackedBin[];
  xLabel?: string;
  yLabel?: string;
  threshold?: DistributionThreshold;
  valueFormat?: (v: number) => string;
  ariaLabel?: string;
  height?: number;
}

const defaultFmt = (v: number) =>
  Math.abs(v) >= 1000
    ? `${(v / 1000).toFixed(1)}k`
    : Number.isInteger(v)
      ? String(v)
      : v.toFixed(1);

/** Stacked bar histogram with colour-blind-safe hatch overlays, optional threshold line, and keyboard inspection. */
export function StackedDistribution({
  bins,
  xLabel,
  yLabel,
  threshold,
  valueFormat = defaultFmt,
  ariaLabel = "Stacked distribution chart",
  height = 275,
}: StackedDistributionProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(wrapRef, 560);
  const reducedMotion = useReducedMotion();
  const baseId = useId().replace(/:/g, "");
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const rotateTicks = width < 480 && bins.length > 5;
  const padLeft = width < 420 ? 42 : 52;
  const padRight = 14;
  const padTop = threshold ? 28 : 20;
  const padBottom = rotateTicks ? (xLabel ? 64 : 52) : xLabel ? 44 : 30;
  const plotW = Math.max(120, width - padLeft - padRight);
  const plotH = Math.max(110, height - padTop - padBottom);

  const geom = useMemo(() => {
    if (bins.length === 0) return null;
    const totals = bins.map((b) => b.segments.reduce((acc, s) => acc + Math.max(0, s.value), 0));
    const maxTotal = Math.max(1, ...totals);
    const yTicks = computeNiceTicks(0, maxTotal, 5);
    const yMin = yTicks[0];
    const yMax = yTicks[yTicks.length - 1];
    const yToPx = (v: number) =>
      padTop + plotH - ((v - yMin) / Math.max(1e-9, yMax - yMin)) * plotH;

    const slotW = plotW / bins.length;
    const barW = Math.max(10, Math.min(48, slotW * 0.72));

    const legendMap = new Map<string, { key: string; label: string; tone: ChartTone }>();
    const placed = bins.map((bin, idx) => {
      const cx = padLeft + slotW * idx + slotW / 2;
      let acc = 0;
      const rects = bin.segments.map((seg) => {
        const val = Math.max(0, seg.value);
        const y0 = yToPx(acc);
        const y1 = yToPx(acc + val);
        acc += val;
        if (!legendMap.has(seg.key)) {
          legendMap.set(seg.key, { key: seg.key, label: seg.label, tone: seg.tone });
        }
        return {
          seg,
          y: y1,
          h: Math.max(0, y0 - y1),
          color: toneColorVar(seg.tone),
        };
      });
      return {
        bin,
        idx,
        cx,
        x: cx - barW / 2,
        barW,
        total: acc,
        rects,
      };
    });

    let thresholdPx: number | null = null;
    if (threshold) {
      const matchIdx =
        threshold.binIndex !== undefined
          ? threshold.binIndex
          : bins.findIndex((b) => b.label === threshold.binLabel);
      if (matchIdx >= 0 && matchIdx < placed.length) {
        thresholdPx = placed[matchIdx].cx;
      }
    }

    return { placed, yTicks, yToPx, legend: Array.from(legendMap.values()), thresholdPx };
  }, [bins, threshold, padLeft, padTop, plotW, plotH]);

  if (!geom) return null;

  const active = activeIdx !== null ? geom.placed[activeIdx] : null;
  const tickStep = !rotateTicks && bins.length > 8 && width < 520 ? 2 : 1;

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

  const patternIdForTone = (tone: string): string | null => {
    if (tone === "violet") return `${baseId}-stripe`;
    if (tone === "indigo") return `${baseId}-dot`;
    if (tone === "amber") return `${baseId}-cross`;
    return null;
  };

  return (
    <div
      ref={wrapRef}
      className={styles.svgWrap}
      data-reduced-motion={reducedMotion ? "true" : undefined}
    >
      <svg
        aria-label={`${ariaLabel}: use Left and Right arrow keys to inspect bins`}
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
            id={`${baseId}-stripe`}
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
              strokeOpacity="0.35"
              strokeWidth="1.6"
            />
          </pattern>
          <pattern id={`${baseId}-dot`} width="6" height="6" patternUnits="userSpaceOnUse">
            <circle cx="3" cy="3" r="1.1" fill="var(--color-bg-base)" fillOpacity="0.4" />
          </pattern>
          <pattern
            id={`${baseId}-cross`}
            width="6"
            height="6"
            patternTransform="rotate(-45)"
            patternUnits="userSpaceOnUse"
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="6"
              stroke="var(--color-bg-base)"
              strokeOpacity="0.38"
              strokeWidth="1.8"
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
          const isActive = activeIdx === idx;
          return (
            <g
              key={`${b.bin.label}-${idx}`}
              onMouseEnter={() => setActiveIdx(idx)}
              onMouseLeave={() => setActiveIdx((prev) => (prev === idx ? null : prev))}
            >
              {b.rects.map((r) => {
                if (r.h <= 0) return null;
                const pat = patternIdForTone(r.seg.tone);
                return (
                  <g key={r.seg.key}>
                    <rect
                      x={b.x}
                      y={r.y}
                      width={b.barW}
                      height={r.h}
                      rx={2}
                      fill={r.color}
                      fillOpacity={isActive ? 0.96 : 0.82}
                      stroke={isActive ? "var(--color-text-primary)" : "var(--color-bg-base)"}
                      strokeWidth={isActive ? 1.2 : 0.6}
                    />
                    {pat && (
                      <rect
                        x={b.x}
                        y={r.y}
                        width={b.barW}
                        height={r.h}
                        rx={2}
                        fill={`url(#${pat})`}
                      />
                    )}
                  </g>
                );
              })}

              {idx % tickStep === 0 && (
                <text
                  className={styles.axisTick}
                  textAnchor={rotateTicks ? "end" : "middle"}
                  transform={
                    rotateTicks
                      ? `translate(${b.cx}, ${padTop + plotH + 11}) rotate(-26)`
                      : undefined
                  }
                  x={rotateTicks ? 0 : b.cx}
                  y={rotateTicks ? 0 : padTop + plotH + 16}
                >
                  {b.bin.label}
                </text>
              )}
            </g>
          );
        })}

        {geom.thresholdPx !== null && threshold && (
          <g>
            <line
              className={styles.baselineLine}
              stroke={toneColorVar(threshold.tone ?? "amber")}
              x1={geom.thresholdPx}
              x2={geom.thresholdPx}
              y1={padTop - 4}
              y2={padTop + plotH}
            />
            <text
              className={styles.statusTag}
              fill={toneColorVar(threshold.tone ?? "amber")}
              textAnchor={geom.thresholdPx > padLeft + plotW * 0.72 ? "end" : "start"}
              x={
                geom.thresholdPx > padLeft + plotW * 0.72
                  ? geom.thresholdPx - 5
                  : geom.thresholdPx + 5
              }
              y={padTop + 10}
            >
              {threshold.label}
            </text>
          </g>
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
      </svg>

      {geom.legend.length > 0 && (
        <div className={styles.legendRow} role="list">
          {geom.legend.map((entry) => (
            <span key={entry.key} className={styles.legendItem} role="listitem">
              <span style={{ color: toneColorVar(entry.tone) }}>
                <SemanticShape kind={toneSemanticKind(entry.tone)} size={12} />
              </span>
              <span>{entry.label}</span>
            </span>
          ))}
        </div>
      )}

      {active && (
        <div
          className={styles.tooltip}
          role="status"
          style={{
            left: `${Math.max(8, Math.min(Math.max(8, width - 205), active.cx - 80))}px`,
            top: `${padTop}px`,
          }}
        >
          <strong>
            {active.bin.label} (total {valueFormat(active.total)})
          </strong>
          {active.bin.segments.map((s) => (
            <div key={s.key} style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <span style={{ color: toneColorVar(s.tone) }}>
                <SemanticShape kind={toneSemanticKind(s.tone)} size={10} />
              </span>
              <span>
                {s.label}: {valueFormat(s.value)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
