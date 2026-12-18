/** Pure 3D math for Fibonacci lattice points, tier selection, quaternions, and ray-sphere taps. */

export type OrbQualityTier = "high" | "medium" | "low";

export const ORB_TIER_POINT_COUNTS: Record<OrbQualityTier, number> = {
  high: 40_000,
  medium: 18_000,
  low: 7_000,
};

export const ORB_FLOATS_PER_POINT = 5; // x, y, z, seed, sizeJitter

export interface OrbPreset {
  tierOverride: "auto" | OrbQualityTier;
  pointSize: number;
  noiseScale: number;
  noiseSpeed: number;
  wobble: number;
  breathRate: number;
  bloom: number;
  rippleSpeed: number;
  rippleWidth: number;
  rippleLife: number;
  rimStrength: number;
  palette: {
    violet: string;
    magenta: string;
    teal: string;
    indigo: string;
    amber: string;
  };
}

/** Generate N evenly spaced points on the unit sphere (stride 5: x, y, z, seed, jitter). */
export function buildFibonacciLattice(count: number): Float32Array {
  const n = Math.max(1, Math.floor(count));
  const out = new Float32Array(n * ORB_FLOATS_PER_POINT);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i += 1) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const y = 1 - t * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    const base = i * ORB_FLOATS_PER_POINT;
    out[base] = Math.cos(theta) * radius;
    out[base + 1] = y;
    out[base + 2] = Math.sin(theta) * radius;
    out[base + 3] = ((i * 9301 + 49297) % 233280) / 233280;
    out[base + 4] = ((i * 4253 + 17389) % 199999) / 199999;
  }
  return out;
}
