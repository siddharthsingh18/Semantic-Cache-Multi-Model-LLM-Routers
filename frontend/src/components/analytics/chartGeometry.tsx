import type { ReactElement } from "react";

const SERIES_DASH_PATTERNS = ["none", "6 3", "2 3", "10 4 2 4"] as const;

export type MarkerShape = "circle" | "square" | "diamond" | "triangle";

const MARKER_SHAPES: readonly MarkerShape[] = ["circle", "square", "diamond", "triangle"];

/** Computes decade ticks (1, 10, 100...) spanning positive bounds. */
export function computeLogTicks(rawMin: number, rawMax: number): number[] {
  const safeMin = Math.max(1e-6, rawMin);
  const safeMax = Math.max(safeMin * 1.1, rawMax);
  const minExp = Math.floor(Math.log10(safeMin));
  const maxExp = Math.ceil(Math.log10(safeMax));
  const ticks: number[] = [];
  for (let exp = minExp; exp <= maxExp; exp++) {
    ticks.push(10 ** exp);
  }
  return ticks.length >= 2 ? ticks : [safeMin, safeMax];
}

/** Returns a deterministic stroke dash pattern for distinguishing lines without relying on colour alone. */
export function seriesStrokeDash(index: number, forceDashed?: boolean): string | undefined {
  if (forceDashed) return "6 4";
  const pattern = SERIES_DASH_PATTERNS[index % SERIES_DASH_PATTERNS.length];
  return pattern === "none" ? undefined : pattern;
}

/** Returns a distinct geometric marker shape per series index. */
export function seriesMarkerShape(index: number): MarkerShape {
  return MARKER_SHAPES[index % MARKER_SHAPES.length];
}

/** Renders an SVG marker glyph centered at (cx, cy) with visual radius r. */
export function renderMarkerGlyph(opts: {
  shape: MarkerShape;
  cx: number;
  cy: number;
  r: number;
  fill: string;
  stroke?: string;
  strokeWidth?: number;
  fillOpacity?: number;
}): ReactElement {
  const {
    shape,
    cx,
    cy,
    r,
    fill,
    stroke = "var(--color-bg-base)",
    strokeWidth = 1.5,
    fillOpacity = 1,
  } = opts;
  if (shape === "square") {
    const side = r * 1.75;
    return (
      <rect
        x={cx - side / 2}
        y={cy - side / 2}
        width={side}
        height={side}
        rx={1}
        fill={fill}
        fillOpacity={fillOpacity}
        stroke={stroke}
        strokeWidth={strokeWidth}
      />
    );
  }
  if (shape === "diamond") {
    const d = r * 1.25;
    const pts = `${cx},${cy - d} ${cx + d},${cy} ${cx},${cy + d} ${cx - d},${cy}`;
    return (
      <polygon
        points={pts}
        fill={fill}
        fillOpacity={fillOpacity}
        stroke={stroke}
        strokeWidth={strokeWidth}
      />
    );
  }
  if (shape === "triangle") {
    const h = r * 1.25;
    const w = r * 1.15;
    const pts = `${cx},${cy - h} ${cx + w},${cy + h * 0.85} ${cx - w},${cy + h * 0.85}`;
    return (
      <polygon
        points={pts}
        fill={fill}
        fillOpacity={fillOpacity}
        stroke={stroke}
        strokeWidth={strokeWidth}
      />
    );
  }
  return (
    <circle
      cx={cx}
      cy={cy}
      r={r}
      fill={fill}
      fillOpacity={fillOpacity}
      stroke={stroke}
      strokeWidth={strokeWidth}
    />
  );
}

/** Nudges sorted 1D label anchor positions apart so direct labels stay >= minGap apart inside [minY, maxY]. */
export function deconflictVerticalPositions(
  items: { id: string; y: number }[],
  minGap: number,
  minY: number,
  maxY: number,
): Map<string, number> {
  const sorted = [...items].sort((a, b) => a.y - b.y);
  const adjusted = sorted.map((item) => ({ ...item }));
  for (let i = 1; i < adjusted.length; i++) {
    const prev = adjusted[i - 1];
    const curr = adjusted[i];
    if (curr.y - prev.y < minGap) {
      curr.y = prev.y + minGap;
    }
  }
  if (adjusted.length > 0 && adjusted[adjusted.length - 1].y > maxY) {
    adjusted[adjusted.length - 1].y = maxY;
    for (let i = adjusted.length - 2; i >= 0; i--) {
      const next = adjusted[i + 1];
      if (next.y - adjusted[i].y < minGap) {
        adjusted[i].y = Math.max(minY, next.y - minGap);
      }
    }
  }
  const map = new Map<string, number>();
  for (const item of adjusted) {
    map.set(item.id, Math.max(minY, Math.min(maxY, item.y)));
  }
  return map;
}
