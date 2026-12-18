import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { formatUsd } from "../lib/format";
import { type GatewayChartEvent, useGatewayEvents } from "../lib/gatewayEvents";
import { useContainerWidth } from "../lib/useContainerWidth";
import { useReducedMotion } from "../lib/useMediaQuery";
import { resampleSeries, useMorphNumbers } from "../lib/useMorphValues";
import { ChartEmptyGuide } from "./ChartEmptyGuide";
import styles from "./Charts.module.css";
import { ErrorState } from "./ErrorState";
import { GlassCard } from "./GlassCard";
import { Skeleton } from "./Skeleton";

export interface CostChartProps {
  cumCost: number[];
  cumBase: number[];
  baselineEstimated?: boolean;
  events?: ReadonlyArray<GatewayChartEvent>;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
}

const HEIGHT = 232;
const PAD = { top: 24, right: 112, bottom: 32, left: 56 };
const MORPH_SAMPLES = 48;

function eventColor(kind: GatewayChartEvent["kind"]): string {
  switch (kind) {
    case "replay":
      return "var(--color-accent-violet)";
    case "guard":
      return "var(--color-text-muted)";
    case "error_spike":
      return "var(--color-status-danger)";
    case "reset":
    default:
      return "var(--color-text-muted)";
  }
}

export function CostChart({
  cumCost,
  cumBase,
  baselineEstimated = false,
  events,
  loading = false,
  error,
  onRetry,
}: CostChartProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const width = useContainerWidth(wrapRef, 560);
  const reducedMotion = useReducedMotion();
  const storeEvents = useGatewayEvents();
  const uid = useId();
  const gradId = `${uid}-area`;
  const strokeGradId = `${uid}-stroke`;

  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [hoveredSeries, setHoveredSeries] = useState<"gateway" | "baseline" | null>(null);
  const [activeEventId, setActiveEventId] = useState<string | null>(null);
  const [pulseSeq, setPulseSeq] = useState(0);
  const [freshArriveActive, setFreshArriveActive] = useState(false);
  const prevLenRef = useRef(0);
  const arriveTimerRef = useRef<number | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  const count = Math.min(cumCost.length, cumBase.length);
  const plotW = Math.max(120, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;

  const resampledCost = useMemo(
    () => (count > 0 ? resampleSeries(cumCost.slice(0, count), MORPH_SAMPLES) : []),
    [cumCost, count],
  );
  const resampledBase = useMemo(
    () => (count > 0 ? resampleSeries(cumBase.slice(0, count), MORPH_SAMPLES) : []),
    [cumBase, count],
  );

  const rawMax = Math.max(
    0.0001,
    ...cumBase.slice(0, count),
    ...cumCost.slice(0, count),
  );
  const morphedCostCurve = useMorphNumbers("cost-chart-cost", resampledCost, reducedMotion, {
    minRelChange: 0.01,
    valueToPxScale: plotH / rawMax,
    minPxChange: 1,
  });
  const morphedBaseCurve = useMorphNumbers("cost-chart-base", resampledBase, reducedMotion, {
    minRelChange: 0.01,
    valueToPxScale: plotH / rawMax,
    minPxChange: 1,
  });

  const targetXhairNorm = count > 1 && activeIdx !== null ? activeIdx / (count - 1) : 1;
  const [morphedXhairNorm] = useMorphNumbers("cost-chart-xhair", [targetXhairNorm], reducedMotion, {
    minRelChange: 0.002,
    valueToPxScale: plotW,
    minPxChange: 1,
  });

  useEffect(() => {
    if (!reducedMotion && count > prevLenRef.current && prevLenRef.current > 0) {
      setPulseSeq((s) => s + 1);
      setFreshArriveActive(true);
      if (arriveTimerRef.current !== null) window.clearTimeout(arriveTimerRef.current);
      arriveTimerRef.current = window.setTimeout(() => {
        setFreshArriveActive(false);
        arriveTimerRef.current = null;
      }, 880);
    }
    prevLenRef.current = count;
  }, [count, reducedMotion]);

  useEffect(() => {
    return () => {
      if (arriveTimerRef.current !== null) window.clearTimeout(arriveTimerRef.current);
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    };
  }, []);

  const visibleEvents = useMemo(() => {
    if (count === 0) return [];
    const source = events ?? storeEvents;
    return source
      .filter((ev) => ev.sampleIndex <= count + 1)
      .slice(-6)
      .map((ev) => ({
        ...ev,
        clampedIdx: Math.min(count - 1, Math.max(0, ev.sampleIndex - 1)),
      }));
  }, [count, events, storeEvents]);

  if (loading) {
    return (
      <GlassCard className={styles.chartCard} tint="neutral">
        <Skeleton height="1.25rem" width="12rem" />
        <Skeleton height="13rem" variant="rect" />
      </GlassCard>
    );
  }

  if (error) {
    return (
      <ErrorState
        headingLevel="h3"
        message={error instanceof Error ? error.message : "Could not render cumulative spend."}
        onRetry={onRetry}
        title="Spend chart unavailable"
      />
    );
  }

  if (count === 0) {
    return (
      <GlassCard className={styles.chartCard} tint="neutral">
        <div className={styles.header}>
          <h3 className={styles.title}>Cumulative spend</h3>
        </div>
        <ChartEmptyGuide
          description="Compare gateway spend against the always-large baseline once requests run."
          subTitle="No spend data"
          variant="line"
        />
      </GlassCard>
    );
  }

  const costCurve = morphedCostCurve.length === MORPH_SAMPLES ? morphedCostCurve : resampledCost;
  const baseCurve = morphedBaseCurve.length === MORPH_SAMPLES ? morphedBaseCurve : resampledBase;
  const curveLen = costCurve.length;
  const maxVal = Math.max(0.0001, ...baseCurve, ...costCurve, rawMax);

  const xAt = (idx: number) =>
    count <= 1 ? PAD.left + plotW : PAD.left + (idx / (count - 1)) * plotW;
  const xNorm = (normIdx: number) => PAD.left + (normIdx / Math.max(1, curveLen - 1)) * plotW;
  const yAt = (val: number) => PAD.top + plotH - (val / maxVal) * plotH;

  const costPoints = costCurve.map((v, i) => `${xNorm(i).toFixed(1)},${yAt(Math.max(0, v)).toFixed(1)}`);
  const basePoints = baseCurve.map((v, i) => `${xNorm(i).toFixed(1)},${yAt(Math.max(0, v)).toFixed(1)}`);
  const costPath =
    count === 1
      ? `M ${PAD.left.toFixed(1)},${yAt(0).toFixed(1)} L ${costPoints[curveLen - 1]}`
      : `M ${costPoints.join(" L ")}`;
  const basePath =
    count === 1
      ? `M ${PAD.left.toFixed(1)},${yAt(0).toFixed(1)} L ${basePoints[curveLen - 1]}`
      : `M ${basePoints.join(" L ")}`;
  const trailPath =
    curveLen >= 5 ? `M ${costPoints.slice(curveLen - 5).join(" L ")}` : costPath;
  const areaPath =
    count === 1
      ? `${costPath} L ${(PAD.left + plotW).toFixed(1)},${(PAD.top + plotH).toFixed(1)} L ${PAD.left.toFixed(1)},${(PAD.top + plotH).toFixed(1)} Z`
      : `${costPath} L ${(PAD.left + plotW).toFixed(1)},${(PAD.top + plotH).toFixed(1)} L ${PAD.left.toFixed(1)},${(PAD.top + plotH).toFixed(1)} Z`;

  const displayIdx = activeIdx !== null ? Math.min(count - 1, activeIdx) : count - 1;
  const xhairX = activeIdx !== null ? PAD.left + (morphedXhairNorm ?? targetXhairNorm) * plotW : xAt(displayIdx);
  const finalCost = cumCost[count - 1];
  const finalBase = cumBase[count - 1];
  const liveEndVal = costCurve[curveLen - 1] ?? finalCost;
  const dimGateway = hoveredSeries === "baseline";
  const dimBaseline = hoveredSeries === "gateway";

  const endX = xAt(count - 1);
  let baseLabelY = yAt(finalBase);
  let costLabelY = yAt(finalCost);
  if (Math.abs(costLabelY - baseLabelY) < 18) {
    baseLabelY = Math.max(PAD.top + 10, baseLabelY - 9);
    costLabelY = Math.min(PAD.top + plotH - 4, baseLabelY + 18);
  }

  const activeEvent = visibleEvents.find((ev) => ev.id === activeEventId) ?? null;

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const cur = activeIdx ?? count - 1;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setActiveIdx(Math.max(0, cur - 1));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setActiveIdx(Math.min(count - 1, cur + 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIdx(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIdx(count - 1);
    }
  };

  return (
    <GlassCard className={styles.chartCard} tint="neutral">
      <div className={styles.header}>
        <h3 className={styles.title}>Cumulative spend</h3>
        <span className={styles.summary} data-testid="cost-chart-summary">
          Gateway {formatUsd(finalCost)} vs Baseline {formatUsd(finalBase)}
          {baselineEstimated ? " (est.)" : ""}
        </span>
      </div>

      <div className={styles.wrap} ref={wrapRef}>
        {activeEvent ? (
          <div className={styles.frostedTooltip} role="presentation">
            {activeEvent.label} · {activeEvent.detail} (#{activeEvent.clampedIdx + 1})
          </div>
        ) : (
          activeIdx !== null && (
            <div className={styles.frostedTooltip} role="presentation">
              #{displayIdx + 1}: {formatUsd(cumCost[displayIdx])} vs {formatUsd(cumBase[displayIdx])}
            </div>
          )
        )}
        <svg
          aria-label={`Cumulative spend chart: Gateway ${formatUsd(finalCost)} vs always-large baseline ${formatUsd(finalBase)}. Use left and right arrow keys to inspect samples.`}
          className={styles.svg}
          onKeyDown={handleKeyDown}
          onMouseLeave={() => {
            if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
            setActiveIdx(null);
          }}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * width - PAD.left;
            const norm = Math.min(1, Math.max(0, relX / plotW));
            const targetSample = Math.round(norm * (count - 1));
            if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
            hoverTimerRef.current = window.setTimeout(() => {
              setActiveIdx(targetSample);
              hoverTimerRef.current = null;
            }, 16);
          }}
          role="img"
          tabIndex={0}
          viewBox={`0 0 ${String(width)} ${String(HEIGHT)}`}
        >
          <defs>
            <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--color-tier-cache)" stopOpacity="0.11" />
              <stop offset="100%" stopColor="var(--color-tier-cache)" stopOpacity="0" />
            </linearGradient>
            <linearGradient id={strokeGradId} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor="var(--color-tier-cache)" />
              <stop offset="100%" stopColor="var(--color-tier-small)" />
            </linearGradient>
          </defs>

          <text className={styles.axisUnit} x={PAD.left} y={13}>
            USD ($)
          </text>
          <text className={styles.axisUnit} textAnchor="end" x={PAD.left + plotW} y={HEIGHT - 6}>
            Requests (1–{count.toLocaleString()})
          </text>

          {[0, 0.5, 1].map((frac) => {
            const y = PAD.top + plotH * (1 - frac);
            const label = formatUsd(maxVal * frac);
            return (
              <g key={frac}>
                <line
                  className={styles.gridLine}
                  x1={PAD.left}
                  x2={PAD.left + plotW}
                  y1={y}
                  y2={y}
                />
                <text className={styles.axisLabel} textAnchor="end" x={PAD.left - 8} y={y + 4}>
                  {label}
                </text>
              </g>
            );
          })}

          <path d={areaPath} fill={`url(#${gradId})`} opacity={dimGateway ? 0.25 : 1} />
          <path
            className={[styles.baseLine, dimBaseline ? styles.dimmedSeries : ""]
              .filter(Boolean)
              .join(" ")}
            d={basePath}
          />
          <path
            className={[styles.costLine, dimGateway ? styles.dimmedSeries : ""]
              .filter(Boolean)
              .join(" ")}
            d={costPath}
            stroke={`url(#${strokeGradId})`}
          />

          <line
            className={styles.markerLineP50}
            x1={xhairX}
            x2={xhairX}
            y1={PAD.top}
            y2={PAD.top + plotH}
          />
          {!reducedMotion && freshArriveActive && pulseSeq > 0 && (
            <g className={styles.liveHeadTrail} key={pulseSeq}>
              <path
                className={styles.liveTrailPath}
                d={trailPath}
              />
              <circle
                className={`${styles.liveHeadRing} ${styles.liveHeadPulse}`}
                cx={endX}
                cy={yAt(liveEndVal)}
                r={7}
              />
              <circle
                cx={endX}
                cy={yAt(liveEndVal)}
                fill="var(--color-accent-teal)"
                r={5.2}
              />
            </g>
          )}
          <circle
            cx={xhairX}
            cy={yAt(cumCost[displayIdx])}
            fill="var(--color-accent-teal)"
            r={4.5}
          />
          <circle
            cx={xhairX}
            cy={yAt(cumBase[displayIdx])}
            fill="var(--color-text-muted)"
            r={3.5}
          />

          {visibleEvents.map((ev) => {
            const ex = xAt(ev.clampedIdx);
            const ey = yAt(cumCost[ev.clampedIdx]);
            const col = eventColor(ev.kind);
            return (
              <g
                aria-label={`Event at request ${String(ev.clampedIdx + 1)}: ${ev.label}`}
                className={styles.eventPin}
                data-testid={`cost-event-${ev.kind}`}
                key={ev.id}
                onBlur={() => {
                  setActiveEventId(null);
                }}
                onFocus={() => {
                  setActiveEventId(ev.id);
                }}
                onMouseEnter={() => {
                  setActiveEventId(ev.id);
                }}
                onMouseLeave={() => {
                  setActiveEventId(null);
                }}
                role="button"
                tabIndex={0}
              >
                <line
                  stroke={col}
                  strokeDasharray="2 2"
                  strokeOpacity="0.65"
                  strokeWidth="1"
                  x1={ex}
                  x2={ex}
                  y1={ey}
                  y2={PAD.top + plotH}
                />
                <polygon
                  fill={col}
                  points={`${ex.toFixed(1)},${(ey - 6).toFixed(1)} ${(ex + 5).toFixed(1)},${ey.toFixed(1)} ${ex.toFixed(1)},${(ey + 6).toFixed(1)} ${(ex - 5).toFixed(1)},${ey.toFixed(1)}`}
                />
              </g>
            );
          })}

          <g
            onMouseEnter={() => {
              setHoveredSeries("baseline");
            }}
            onMouseLeave={() => {
              setHoveredSeries(null);
            }}
            opacity={dimBaseline ? 0.35 : 1}
          >
            <text
              className={styles.directLabel}
              dominantBaseline="middle"
              fill="var(--color-text-muted)"
              x={endX + 8}
              y={baseLabelY}
            >
              Base {formatUsd(finalBase)}
            </text>
          </g>
          <g
            onMouseEnter={() => {
              setHoveredSeries("gateway");
            }}
            onMouseLeave={() => {
              setHoveredSeries(null);
            }}
            opacity={dimGateway ? 0.35 : 1}
          >
            <text
              className={styles.directLabel}
              dominantBaseline="middle"
              fill="var(--color-tier-cache)"
              x={endX + 8}
              y={costLabelY}
            >
              Oriel {formatUsd(finalCost)}
            </text>
          </g>
        </svg>
      </div>

      <div aria-live="polite" className={styles.readout}>
        Sample {displayIdx + 1}/{count}: Gateway {formatUsd(cumCost[displayIdx])} · Baseline{" "}
        {formatUsd(cumBase[displayIdx])}
        {activeEvent ? ` · ${activeEvent.label}` : ""}
      </div>

      <div className="srOnly">
        <table>
          <caption>Cumulative spend series</caption>
          <thead>
            <tr>
              <th>Sample</th>
              <th>Gateway cost</th>
              <th>Baseline cost</th>
            </tr>
          </thead>
          <tbody>
            {cumCost.slice(0, count).map((c, idx) => (
              <tr key={idx}>
                <td>{idx + 1}</td>
                <td>{formatUsd(c)}</td>
                <td>{formatUsd(cumBase[idx])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </GlassCard>
  );
}
