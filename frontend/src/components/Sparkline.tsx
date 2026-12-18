import { useId } from "react";
import styles from "./Sparkline.module.css";

export type SparklineTone = "teal" | "violet" | "indigo" | "amber" | "neutral";

export interface SparklineProps {
  values: number[];
  tone?: SparklineTone;
  width?: number;
  height?: number;
  className?: string;
}

const STROKE_MAP: Record<SparklineTone, string> = {
  teal: "var(--color-tier-cache)",
  violet: "var(--color-tier-small)",
  indigo: "var(--color-tier-large)",
  amber: "var(--color-status-guard)",
  neutral: "var(--color-text-muted)",
};

function downsample(values: number[], maxPoints = 24): number[] {
  if (values.length <= maxPoints) return values;
  const out: number[] = [];
  const step = (values.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    out.push(values[Math.round(i * step)]);
  }
  return out;
}

/**
 * Compact vector sparkline bound strictly to theme tokens.
 */
export function Sparkline({
  values,
  tone = "teal",
  width = 88,
  height = 24,
  className,
}: SparklineProps) {
  const uid = useId();
  const fillId = `${uid}-fill`;
  const clean = downsample(values.filter((n) => Number.isFinite(n)));

  if (clean.length < 2) {
    const midY = (height / 2).toFixed(1);
    return (
      <svg
        aria-hidden="true"
        className={[styles.spark, className ?? ""].filter(Boolean).join(" ")}
        height={height}
        viewBox={`0 0 ${String(width)} ${String(height)}`}
        width={width}
      >
        <line
          opacity="0.35"
          stroke={STROKE_MAP[tone]}
          strokeDasharray="2 3"
          strokeWidth="1.25"
          x1="2"
          x2={String(width - 2)}
          y1={midY}
          y2={midY}
        />
      </svg>
    );
  }

  let min = clean[0];
  let max = clean[0];
  for (const val of clean) {
    if (val < min) min = val;
    if (val > max) max = val;
  }
  const span = max - min;
  const padY = 3;
  const plotH = Math.max(4, height - padY * 2);
  const stepX = (width - 4) / Math.max(1, clean.length - 1);

  const coords = clean.map((val, idx) => {
    const x = 2 + idx * stepX;
    const ratio = span === 0 ? 0.5 : (val - min) / span;
    const y = padY + (1 - ratio) * plotH;
    return [x, y] as const;
  });

  const lineD = coords
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");
  const last = coords[coords.length - 1];
  const areaD = `${lineD} L${last[0].toFixed(1)},${String(height)} L${coords[0][0].toFixed(1)},${String(height)} Z`;
  const stroke = STROKE_MAP[tone];

  return (
    <svg
      aria-hidden="true"
      className={[styles.spark, className ?? ""].filter(Boolean).join(" ")}
      height={height}
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      width={width}
    >
      <defs>
        <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaD} fill={`url(#${fillId})`} />
      <path
        d={lineD}
        fill="none"
        stroke={stroke}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.75"
      />
      <circle cx={last[0].toFixed(1)} cy={last[1].toFixed(1)} fill={stroke} r="2" />
    </svg>
  );
}
