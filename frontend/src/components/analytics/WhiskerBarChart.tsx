import { type KeyboardEvent, useId, useMemo, useRef, useState } from "react";
import {
  matchesAnalyticsHighlight,
  setAnalyticsHighlight,
  useAnalyticsUi,
} from "../../features/analytics/analyticsStore";
import type { WhiskerGroup } from "../../features/analytics/selectors";
import { useContainerWidth } from "../../lib/useContainerWidth";
import { useReducedMotion } from "../../lib/useMediaQuery";
import { SemanticShape } from "../SemanticShape";
import styles from "./AnalyticsCharts.module.css";
import { computeNiceTicks, toneColorVar, toneSemanticKind } from "./chartUtils";

export interface WhiskerBarChartProps {
  groups: ReadonlyArray<WhiskerGroup>;
  yUnit: string;
  yDomain?: [number, number];
  baseline?: { value: number; label: string };
  compact?: boolean;
  ariaLabel?: string;
}

const HEIGHT = 236;

export function WhiskerBarChart({
  groups,
  yUnit,
  yDomain,
  baseline,
  compact = false,
  ariaLabel = "Grouped bar chart with confidence intervals",
}: WhiskerBarChartProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const width = useContainerWidth(wrapRef, compact ? 280 : 540);
  const reducedMotion = useReducedMotion();
  const ui = useAnalyticsUi();
  const uid = useId();
  const [activeFlatIdx, setActiveFlatIdx] = useState<number | null>(null);

  const flatBars = useMemo(() => {
    const out: Array<{
      groupIdx: number;
      itemIdx: number;
      group: string;
      item: WhiskerGroup["items"][number];
    }> = [];
    groups.forEach((g, gi) => {
      g.items.forEach((item, ii) => {
        out.push({ groupIdx: gi, itemIdx: ii, group: g.group, item });
      });
    });
    return out;
  }, [groups]);

  if (groups.length === 0 || flatBars.length === 0) {
    return null;
  }

  const allVals: number[] = [];
  for (const b of flatBars) {
    allVals.push(b.item.value);
    if (b.item.ciLow !== undefined) allVals.push(b.item.ciLow);
    if (b.item.ciHigh !== undefined) allVals.push(b.item.ciHigh);
  }
  if (baseline) allVals.push(baseline.value);

  const rawMin = yDomain ? yDomain[0] : Math.min(0, ...allVals);
  const rawMax = yDomain ? yDomain[1] : Math.max(1e-6, ...allVals) * 1.12;
  const ticks = computeNiceTicks(rawMin, rawMax, compact ? 4 : 5);
  const minVal = ticks[0];
  const maxVal = ticks[ticks.length - 1];
  const span = Math.max(1e-6, maxVal - minVal);

  const estLeft = compact ? 38 : 48;
  const estRight = compact ? 12 : 20;
  const plotW = Math.max(120, width - estLeft - estRight);
  const groupW = plotW / groups.length;
  const rotateGroupLabels = width < 400 || groupW < 115;

  const pad = compact
    ? { top: 22, right: estRight, bottom: 42, left: estLeft }
    : { top: 26, right: estRight, bottom: rotateGroupLabels ? 64 : 52, left: estLeft };
  const h = compact ? 180 : HEIGHT;
  const plotH = h - pad.top - pad.bottom;

  const toY = (v: number) => pad.top + ((maxVal - v) / span) * plotH;

  const activeBar = activeFlatIdx !== null ? flatBars[activeFlatIdx] : null;
  const formatV = (v: number) => (Math.abs(v) < 1 ? v.toFixed(3) : v.toFixed(1));

  const legendEntries = Array.from(
    new Map(
      flatBars.map((b) => [b.item.label, { label: b.item.label, tone: b.item.tone }]),
    ).values(),
  );

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (flatBars.length === 0) return;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      setActiveFlatIdx((prev) => (prev === null ? 0 : Math.min(flatBars.length - 1, prev + 1)));
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      setActiveFlatIdx((prev) => (prev === null ? flatBars.length - 1 : Math.max(0, prev - 1)));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveFlatIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveFlatIdx(flatBars.length - 1);
    } else if (e.key === "Escape") {
      setActiveFlatIdx(null);
    }
  };

  let runningFlat = 0;

  return (
    <div
      aria-label={ariaLabel}
      className={styles.svgWrap}
      onKeyDown={handleKeyDown}
      onMouseLeave={() => {
        setActiveFlatIdx(null);
        setAnalyticsHighlight(null);
      }}
      ref={wrapRef}
      role="group"
      tabIndex={0}
    >
      {activeBar && (
        <div className={styles.tooltip} role="status">
          <strong>
            {activeBar.group} · {activeBar.item.label}
          </strong>
          : {formatV(activeBar.item.value)} {yUnit}
          {activeBar.item.ciLow !== undefined && activeBar.item.ciHigh !== undefined
            ? ` [95% CI ${formatV(activeBar.item.ciLow)}–${formatV(activeBar.item.ciHigh)}]`
            : ""}
          {activeBar.item.statusText ? ` (${activeBar.item.statusText})` : ""}
        </div>
      )}

      <svg
        aria-label={ariaLabel}
        className={styles.svg}
        role="img"
        viewBox={`0 0 ${String(width)} ${String(h)}`}
      >
        <defs>
          {(["teal", "violet", "indigo", "amber", "rose", "neutral"] as const).map((tone, idx) => (
            <pattern
              height="6"
              id={`${uid}-pat-${tone}`}
              key={tone}
              patternTransform={`rotate(${String(35 + idx * 25)})`}
              patternUnits="userSpaceOnUse"
              width="6"
            >
              <line
                stroke={toneColorVar(tone)}
                strokeOpacity="0.35"
                strokeWidth="1.5"
                x1="0"
                x2="0"
                y1="0"
                y2="6"
              />
            </pattern>
          ))}
        </defs>

        <text className={styles.axisUnit} x={pad.left} y={14}>
          {yUnit}
        </text>

        {ticks.map((t) => {
          const y = toY(t);
          return (
            <g key={t}>
              <line className={styles.gridLine} x1={pad.left} x2={pad.left + plotW} y1={y} y2={y} />
              <text className={styles.axisTick} textAnchor="end" x={pad.left - 6} y={y + 4}>
                {formatV(t)}
              </text>
            </g>
          );
        })}

        {ui.showAnnotations && baseline && (
          <g>
            <line
              className={styles.baselineLine}
              x1={pad.left}
              x2={pad.left + plotW}
              y1={toY(baseline.value)}
              y2={toY(baseline.value)}
            />
            <text
              className={styles.statusTag}
              textAnchor="end"
              x={pad.left + plotW}
              y={toY(baseline.value) - 5}
            >
              {baseline.label}
            </text>
          </g>
        )}

        {groups.map((grp, gi) => {
          const gLeft = pad.left + gi * groupW + Math.min(8, groupW * 0.12);
          const gInnerW = Math.max(12, groupW - Math.min(16, groupW * 0.24));
          const barW = Math.max(
            8,
            (gInnerW - Math.max(0, grp.items.length - 1) * 4) / grp.items.length,
          );
          const gxCenter = pad.left + (gi + 0.5) * groupW;
          const zeroY = toY(Math.max(minVal, 0));

          return (
            <g key={grp.group}>
              {grp.items.map((item, ii) => {
                const flatIndex = runningFlat;
                runningFlat += 1;
                const bx = gLeft + ii * (barW + 4);
                const valY = toY(item.value);
                const rectY = Math.min(valY, zeroY);
                const rectH = Math.max(2, Math.abs(zeroY - valY));
                const cx = bx + barW / 2;
                const isSelected = activeFlatIdx === flatIndex;
                const col = toneColorVar(item.tone);
                const extMatch = matchesAnalyticsHighlight(ui.highlightedKey, [
                  grp.group,
                  `${grp.group} (${item.label})`,
                ]);
                const dimmed = (activeFlatIdx !== null && !isSelected) || !extMatch;

                return (
                  <g
                    className={styles.focusTarget}
                    key={`${grp.group}-${item.label}`}
                    onMouseEnter={() => {
                      setActiveFlatIdx(flatIndex);
                      setAnalyticsHighlight(grp.group);
                    }}
                    opacity={dimmed ? 0.4 : 1}
                    style={{
                      transition: reducedMotion
                        ? "none"
                        : "opacity var(--duration-tap) var(--ease-out-expo)",
                    }}
                  >
                    <rect
                      fill={col}
                      fillOpacity="0.42"
                      height={rectH}
                      rx="4"
                      stroke={col}
                      strokeWidth={isSelected ? "2" : "1.2"}
                      width={barW}
                      x={bx}
                      y={rectY}
                    />
                    <rect
                      fill={`url(#${uid}-pat-${item.tone})`}
                      height={rectH}
                      pointerEvents="none"
                      rx="4"
                      width={barW}
                      x={bx}
                      y={rectY}
                    />

                    {ui.showCi && item.ciLow !== undefined && item.ciHigh !== undefined && (
                      <g stroke="var(--color-text-primary)" strokeWidth="1.4">
                        <line x1={cx} x2={cx} y1={toY(item.ciHigh)} y2={toY(item.ciLow)} />
                        <line x1={cx - 4} x2={cx + 4} y1={toY(item.ciHigh)} y2={toY(item.ciHigh)} />
                        <line x1={cx - 4} x2={cx + 4} y1={toY(item.ciLow)} y2={toY(item.ciLow)} />
                      </g>
                    )}

                    {!compact &&
                      barW >= 34 &&
                      !(
                        ui.showCi &&
                        item.ciHigh !== undefined &&
                        toY(item.ciHigh) <= pad.top + 16
                      ) && (
                        <text
                          className={styles.directLabel}
                          textAnchor="middle"
                          x={cx}
                          y={Math.max(
                            pad.top + 8,
                            (ui.showCi && item.ciHigh !== undefined ? toY(item.ciHigh) : rectY) - 6,
                          )}
                        >
                          {formatV(item.value)}
                        </text>
                      )}

                    {ui.showAnnotations && !compact && barW >= 64 && item.statusText && (
                      <text
                        className={styles.statusTag}
                        fill={col}
                        textAnchor="middle"
                        x={cx}
                        y={Math.max(
                          pad.top + 8,
                          (item.ciHigh !== undefined ? toY(item.ciHigh) : rectY) - 18,
                        )}
                      >
                        {item.statusText}
                      </text>
                    )}
                  </g>
                );
              })}

              <text
                className={styles.axisTick}
                textAnchor={rotateGroupLabels ? "end" : "middle"}
                transform={
                  rotateGroupLabels
                    ? `rotate(-24 ${String(gxCenter)} ${String(pad.top + plotH + 14)})`
                    : undefined
                }
                x={gxCenter}
                y={pad.top + plotH + 16}
              >
                {grp.group.length > 20 ? `${grp.group.slice(0, 18)}…` : grp.group}
              </text>
            </g>
          );
        })}
      </svg>

      {legendEntries.length > 1 && (
        <div className={styles.legendRow}>
          {legendEntries.map((ent) => (
            <span className={styles.legendItem} key={ent.label}>
              <span style={{ color: toneColorVar(ent.tone), display: "inline-flex" }}>
                <SemanticShape kind={toneSemanticKind(ent.tone)} size={12} />
              </span>
              <span>{ent.label}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
