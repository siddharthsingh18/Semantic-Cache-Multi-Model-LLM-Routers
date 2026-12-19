import { type ReactNode, startTransition, useEffect, useState } from "react";
import { Badge } from "../../components/Badge";
import { Chip } from "../../components/Chip";
import { GlassCard } from "../../components/GlassCard";
import { OdometerCounter } from "../../components/OdometerCounter";
import { Sparkline, type SparklineTone } from "../../components/Sparkline";
import { badgeToneForHonesty } from "../../components/analytics";
import { useMotionMode } from "../../lib/motionStore";
import styles from "./AnalyticsPage.module.css";
import type { HonestyBadge } from "./selectors";

const DEFAULT_DEFERRED_FALLBACK = <div aria-hidden="true" style={{ minHeight: "18rem" }} />;

/**
 * Defers heavy secondary grid charts by `frames` animation frames under full motion so
 * clicking a tab keeps each commit strictly within the 16.7ms / 24ms frame budget.
 */
export function DeferredBelowFold({
  children,
  frames = 2,
  fallback = DEFAULT_DEFERRED_FALLBACK,
}: {
  children: ReactNode;
  frames?: number;
  fallback?: ReactNode;
}) {
  const motionMode = useMotionMode();
  const [ready, setReady] = useState(
    () => motionMode !== "full" || typeof requestAnimationFrame === "undefined",
  );

  useEffect(() => {
    if (ready) return undefined;
    let rafId = 0;
    let remaining = Math.max(1, frames);
    const tick = () => {
      remaining -= 1;
      if (remaining <= 0) {
        startTransition(() => setReady(true));
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [ready, frames]);

  return ready ? <>{children}</> : <>{fallback}</>;
}

export interface AnalyticsHeroCardProps {
  label: string;
  metric: string;
  unit?: string;
  badge: HonestyBadge;
  n?: number | null;
  updatedAt?: string | null;
  headline?: string | null;
  sparkValues?: number[];
  sparkTone?: SparklineTone;
  tint?: "teal" | "violet" | "indigo" | "neutral";
  extraBadge?: ReactNode;
}

/** Single large computed hero banner per tab with serif odometer numeral, badge, sample size, and sparkline. */
export function AnalyticsHeroCard({
  label,
  metric,
  unit,
  badge,
  n,
  updatedAt,
  headline,
  sparkValues,
  sparkTone = "teal",
  tint = "teal",
  extraBadge,
}: AnalyticsHeroCardProps) {
  return (
    <GlassCard tint={tint}>
      <div className={styles.heroCard}>
        <div className={styles.heroMetricGroup}>
          <div className={styles.heroBadgeRow}>
            <span className={styles.filterLabel}>{label}</span>
            <Badge tone={badgeToneForHonesty(badge)}>{badge}</Badge>
            {extraBadge}
            {typeof n === "number" && Number.isFinite(n) && (
              <span className={styles.monoMeta}>n={n.toLocaleString()}</span>
            )}
            {updatedAt && <span className={styles.monoMeta}>{updatedAt}</span>}
          </div>
          <div className={styles.heroNumeralRow}>
            <OdometerCounter className={styles.heroNumeral} value={metric} />
            {unit && <span className={styles.heroUnit}>{unit}</span>}
          </div>
          {headline && <p className={styles.heroHeadline}>{headline}</p>}
        </div>
        {sparkValues && sparkValues.length >= 2 && (
          <div className={styles.heroSide}>
            <Sparkline height={42} tone={sparkTone} values={sparkValues} width={148} />
          </div>
        )}
      </div>
    </GlassCard>
  );
}

export interface FilterChipOption {
  value: string;
  label: string;
}

export interface FilterChipsRowProps {
  label: string;
  options: FilterChipOption[];
  value: string;
  onChange: (nextValue: string) => void;
}

/** URL-backed filter chip group keeping at most one compact visual bar per tab. */
export function FilterChipsRow({ label, options, value, onChange }: FilterChipsRowProps) {
  return (
    <div aria-label={label} className={styles.filterGroup} role="group">
      <span className={styles.filterLabel}>{label}</span>
      {options.map((opt) => (
        <Chip key={opt.value} selected={value === opt.value} onClick={() => onChange(opt.value)}>
          {opt.label}
        </Chip>
      ))}
    </div>
  );
}

export interface CompareMetricRow {
  metric: string;
  valueA: string;
  valueB: string;
  delta: string;
}

export interface ComparePanelProps {
  title: string;
  options: { key: string; label: string }[];
  keyA: string;
  keyB: string;
  onChangeA: (key: string) => void;
  onChangeB: (key: string) => void;
  rows: CompareMetricRow[];
}

/** Side-by-side configuration compare card pinned by URL query parameters. */
export function ComparePanel({
  title,
  options,
  keyA,
  keyB,
  onChangeA,
  onChangeB,
  rows,
}: ComparePanelProps) {
  if (options.length < 2) return null;
  const labelA = options.find((o) => o.key === keyA)?.label ?? keyA;
  const labelB = options.find((o) => o.key === keyB)?.label ?? keyB;

  return (
    <GlassCard tint="neutral">
      <div className={styles.compareGrid}>
        <label style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
          <span className={styles.filterLabel}>{title} — Configuration A</span>
          <select
            aria-label={`${title} configuration A`}
            className={styles.compareSelect}
            value={keyA}
            onChange={(e) => onChangeA(e.target.value)}
          >
            {options.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
          <span className={styles.filterLabel}>{title} — Configuration B</span>
          <select
            aria-label={`${title} configuration B`}
            className={styles.compareSelect}
            value={keyB}
            onChange={(e) => onChangeB(e.target.value)}
          >
            {options.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <table className={styles.compareTable}>
        <thead>
          <tr>
            <th scope="col">Metric</th>
            <th scope="col">{labelA}</th>
            <th scope="col">{labelB}</th>
            <th scope="col">Delta (B − A)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.metric}>
              <td>{r.metric}</td>
              <td>{r.valueA}</td>
              <td>{r.valueB}</td>
              <td className={styles.monoMeta}>{r.delta}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </GlassCard>
  );
}
