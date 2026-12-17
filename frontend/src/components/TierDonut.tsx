import { useId, useState } from "react";
import { formatPercent } from "../lib/format";
import { resolveOrderedTiers } from "../lib/tiers";
import type { GatewayTierConfig } from "../lib/types";
import styles from "./Charts.module.css";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { GlassCard } from "./GlassCard";
import { SemanticShape } from "./SemanticShape";
import { Skeleton } from "./Skeleton";

export interface TierDonutProps {
  split: Record<string, number>;
  tiers?: ReadonlyArray<GatewayTierConfig>;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
}

const SIZE = 180;
const RADIUS = 66;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function TierDonut({ split, tiers, loading = false, error, onRetry }: TierDonutProps) {
  const [selectedTier, setSelectedTier] = useState<string | null>(null);
  const [hoveredTier, setHoveredTier] = useState<string | null>(null);
  const uid = useId();
  const glowId = `${uid}-donut-glow`;

  if (loading) {
    return (
      <GlassCard className={styles.chartCard} tint="neutral">
        <Skeleton height="1.25rem" width="10rem" />
        <Skeleton height="12rem" variant="rect" />
      </GlassCard>
    );
  }

  if (error) {
    return (
      <ErrorState
        headingLevel="h3"
        message={error instanceof Error ? error.message : "Could not render tier split."}
        onRetry={onRetry}
        title="Tier split unavailable"
      />
    );
  }

  const orderedMeta = resolveOrderedTiers(tiers, split);
  const metaMap = new Map(orderedMeta.map((m) => [m.key, m]));
  const orderedKeys = orderedMeta.map((m) => m.key);
  const entries = orderedKeys.filter((k) => (split[k] ?? 0) > 0).map((k) => [k, split[k]] as const);
  const total = entries.reduce((sum, [, count]) => sum + count, 0);

  if (total === 0) {
    return (
      <GlassCard className={styles.chartCard} tint="neutral">
        <div className={styles.header}>
          <h3 className={styles.title}>Tier split</h3>
        </div>
        <EmptyState
          description="Tier split appears once traffic reaches cache or configured model endpoints."
          headingLevel="h3"
          title="No tier data"
        />
      </GlassCard>
    );
  }

  let cumulativeOffset = 0;
  const segments = entries.map(([key, count]) => {
    const fraction = count / total;
    const len = fraction * CIRCUMFERENCE;
    const meta = metaMap.get(key);
    const seg = {
      key,
      label: meta?.label ?? key,
      providerModel: meta?.providerModel,
      colorCssVar: meta?.colorCssVar ?? "var(--color-accent-magenta)",
      count,
      fraction,
      len,
      offset: cumulativeOffset,
    };
    cumulativeOffset += len;
    return seg;
  });

  const focusTier = hoveredTier ?? selectedTier;
  const activeSeg = segments.find((s) => s.key === focusTier);
  const centerMain = activeSeg ? formatPercent(activeSeg.fraction) : total.toLocaleString();
  const centerSub = activeSeg ? activeSeg.key : "requests";

  return (
    <GlassCard className={styles.chartCard} tint="neutral">
      <div className={styles.header}>
        <h3 className={styles.title}>Tier split</h3>
        <span className={styles.summary} data-testid="tier-donut-summary">
          {total.toLocaleString()} total · {formatPercent((split.cache ?? 0) / total)} cache
        </span>
      </div>

      <div className={styles.donutWrap} style={{ position: "relative" }}>
        {activeSeg && (
          <div className={styles.frostedTooltip} role="presentation">
            {activeSeg.label}
            {activeSeg.providerModel ? ` (${activeSeg.providerModel})` : ""}:{" "}
            {activeSeg.count.toLocaleString()} ({formatPercent(activeSeg.fraction)})
          </div>
        )}
        <svg
          aria-label={`Tier split donut across ${String(total)} requests`}
          height={SIZE}
          role="img"
          viewBox={`0 0 ${String(SIZE)} ${String(SIZE)}`}
          width={SIZE}
        >
          <defs>
            <filter height="140%" id={glowId} width="140%" x="-20%" y="-20%">
              <feGaussianBlur stdDeviation="3" />
            </filter>
          </defs>
          <circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            fill="none"
            r={RADIUS}
            stroke="var(--color-border-glass)"
            strokeWidth={18}
          />
          {segments.map((seg) => {
            const dimmed = focusTier !== null && focusTier !== seg.key;
            return (
              <g key={seg.key} opacity={dimmed ? 0.28 : 1}>
                <circle
                  cx={SIZE / 2}
                  cy={SIZE / 2}
                  fill="none"
                  filter={`url(#${glowId})`}
                  opacity={0.42}
                  r={RADIUS}
                  stroke={seg.colorCssVar}
                  strokeDasharray={`${String(seg.len)} ${String(CIRCUMFERENCE - seg.len)}`}
                  strokeDashoffset={-seg.offset}
                  strokeWidth={20}
                  transform={`rotate(-90 ${String(SIZE / 2)} ${String(SIZE / 2)})`}
                />
                <circle
                  cx={SIZE / 2}
                  cy={SIZE / 2}
                  fill="none"
                  r={RADIUS}
                  stroke={seg.colorCssVar}
                  strokeDasharray={`${String(seg.len)} ${String(CIRCUMFERENCE - seg.len)}`}
                  strokeDashoffset={-seg.offset}
                  strokeWidth={18}
                  transform={`rotate(-90 ${String(SIZE / 2)} ${String(SIZE / 2)})`}
                />
              </g>
            );
          })}
          <text
            className={styles.donutCenterNum}
            dominantBaseline="middle"
            textAnchor="middle"
            x={SIZE / 2}
            y={SIZE / 2 - 6}
          >
            {centerMain}
          </text>
          <text
            className={styles.donutCenterLabel}
            dominantBaseline="middle"
            textAnchor="middle"
            x={SIZE / 2}
            y={SIZE / 2 + 16}
          >
            {centerSub}
          </text>
        </svg>

        <div aria-label="Tier split legend" className={styles.legend} role="group">
          {segments.map((seg) => {
            const isSelected = selectedTier === seg.key;
            const dimmed = hoveredTier !== null && hoveredTier !== seg.key;
            return (
              <button
                aria-pressed={isSelected}
                className={[styles.legendBtn, isSelected ? styles.legendBtnActive : ""]
                  .filter(Boolean)
                  .join(" ")}
                key={seg.key}
                onBlur={() => {
                  setHoveredTier(null);
                }}
                onClick={() => {
                  setSelectedTier((prev) => (prev === seg.key ? null : seg.key));
                }}
                onFocus={() => {
                  setHoveredTier(seg.key);
                }}
                onMouseEnter={() => {
                  setHoveredTier(seg.key);
                }}
                onMouseLeave={() => {
                  setHoveredTier(null);
                }}
                style={{ opacity: dimmed ? 0.45 : 1 }}
                type="button"
              >
                <span
                  style={{
                    color: seg.colorCssVar,
                    display: "inline-flex",
                    alignItems: "center",
                  }}
                >
                  <SemanticShape
                    kind={
                      seg.key === "cache"
                        ? "cache"
                        : seg.key === "small"
                          ? "small"
                          : "large"
                    }
                    size={12}
                  />
                </span>
                <span>
                  {seg.key}: {seg.count.toLocaleString()} ({formatPercent(seg.fraction)})
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <table className="srOnly">
        <caption>Request distribution by model tier</caption>
        <thead>
          <tr>
            <th>Tier</th>
            <th>Requests</th>
            <th>Share</th>
          </tr>
        </thead>
        <tbody>
          {segments.map((seg) => (
            <tr key={seg.key}>
              <td>{seg.key}</td>
              <td>{seg.count}</td>
              <td>{formatPercent(seg.fraction)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </GlassCard>
  );
}
