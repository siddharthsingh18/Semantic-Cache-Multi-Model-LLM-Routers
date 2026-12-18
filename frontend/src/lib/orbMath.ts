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

export type Vec3 = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];

export const QUAT_IDENTITY: Quat = [0, 0, 0, 1];

/** Build quaternion from small pitch/yaw Euler angles (radians, YXZ). */
export function quatFromAxisAngle(ax: number, ay: number, az: number, rad: number): Quat {
  const half = rad * 0.5;
  const s = Math.sin(half);
  const len = Math.hypot(ax, ay, az) || 1;
  return [(ax / len) * s, (ay / len) * s, (az / len) * s, Math.cos(half)];
}

export function quatMultiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function quatNormalize(q: Quat): Quat {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

/** Column-major 3x3 rotation matrix for WebGL uniformMatrix3fv. */
export function quatToMat3(q: Quat): Float32Array {
  const [x, y, z, w] = q;
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;
  return new Float32Array([
    1 - 2 * (yy + zz),
    2 * (xy + wz),
    2 * (xz - wy),
    2 * (xy - wz),
    1 - 2 * (xx + zz),
    2 * (yz + wx),
    2 * (xz + wy),
    2 * (yz - wx),
    1 - 2 * (xx + yy),
  ]);
}
