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

/** Critically damped quaternion step toward target (`omega` rad/s) preserving angular velocity. */
export function stepQuatCriticallyDamped(
  current: Quat,
  target: Quat,
  velocity: [number, number, number],
  omega: number,
  dt: number,
): Quat {
  const h = Math.min(0.05, Math.max(0.0001, dt));
  const aligned: Quat =
    current[0] * target[0] +
      current[1] * target[1] +
      current[2] * target[2] +
      current[3] * target[3] <
    0
      ? [-target[0], -target[1], -target[2], -target[3]]
      : target;
  // Relative rotation err = aligned^-1 * current (half-angle imaginary offset)
  const ex =
    aligned[3] * current[0] -
    aligned[0] * current[3] -
    aligned[1] * current[2] +
    aligned[2] * current[1];
  const ey =
    aligned[3] * current[1] +
    aligned[0] * current[2] -
    aligned[1] * current[3] -
    aligned[2] * current[0];
  const ez =
    aligned[3] * current[2] -
    aligned[0] * current[1] +
    aligned[1] * current[0] -
    aligned[2] * current[3];

  const exp = Math.exp(-omega * h);
  const cx = velocity[0] + omega * ex;
  const cy = velocity[1] + omega * ey;
  const cz = velocity[2] + omega * ez;

  const nx = (ex + cx * h) * exp;
  const ny = (ey + cy * h) * exp;
  const nz = (ez + cz * h) * exp;

  velocity[0] = (velocity[0] - cx * omega * h) * exp;
  velocity[1] = (velocity[1] - cy * omega * h) * exp;
  velocity[2] = (velocity[2] - cz * omega * h) * exp;

  const sq = Math.min(0.99, nx * nx + ny * ny + nz * nz);
  const delta: Quat = [nx, ny, nz, Math.sqrt(Math.max(0.0001, 1 - sq))];
  return quatNormalize(quatMultiply(aligned, delta));
}

export function rotateVecByQuatConjugate(v: Vec3, q: Quat): Vec3 {
  const [vx, vy, vz] = v;
  const ix = -q[0];
  const iy = -q[1];
  const iz = -q[2];
  const qw = q[3];
  const tx = 2 * (iy * vz - iz * vy);
  const ty = 2 * (iz * vx - ix * vz);
  const tz = 2 * (ix * vy - iy * vx);
  return [
    vx + qw * tx + (iy * tz - iz * ty),
    vy + qw * ty + (iz * tx - ix * tz),
    vz + qw * tz + (ix * ty - iy * tx),
  ];
}

/** Ray-sphere intersection from normalized device coords (`[-1, 1]`, y up) into orb-local unit coords. */
export function intersectRaySphere(
  ndcX: number,
  ndcY: number,
  cameraZ = 2.85,
  tanHalfFov = 0.45,
  sphereRadius = 1.0,
  orbQuat: Quat = QUAT_IDENTITY,
): Vec3 | null {
  const dx = ndcX * tanHalfFov;
  const dy = ndcY * tanHalfFov;
  const dz = -1;
  const invLen = 1 / Math.hypot(dx, dy, dz);
  const rx = dx * invLen;
  const ry = dy * invLen;
  const rz = dz * invLen;
  // Ray origin (0, 0, cameraZ) against sphere centered at origin: |o + t*r|^2 = R^2
  const b = 2 * cameraZ * rz;
  const c = cameraZ * cameraZ - sphereRadius * sphereRadius;
  const disc = b * b - 4 * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) * 0.5;
  if (t <= 0) return null;
  const hx = (t * rx) / sphereRadius;
  const hy = (t * ry) / sphereRadius;
  const hz = (cameraZ + t * rz) / sphereRadius;
  return rotateVecByQuatConjugate([hx, hy, hz], orbQuat);
}

export interface OrbTierSignals {
  hardwareConcurrency?: number;
  deviceMemory?: number;
  dpr?: number;
  gpuRenderer?: string;
  saveData?: boolean;
  p95Ms?: number;
}

const SOFTWARE_OR_LOW_GPU_RE = /swiftshader|llvmpipe|software|mali-g3|mali-4|adreno 3|adreno 4/i;

/** Choose initial or adaptive orb quality tier (`40k` / `18k` / `7k`) from hardware & frame budget. */
export function selectOrbQualityTier(signals: OrbTierSignals = {}): OrbQualityTier {
  const nav =
    typeof navigator !== "undefined"
      ? (navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } })
      : null;
  const cores = signals.hardwareConcurrency ?? nav?.hardwareConcurrency ?? 8;
  const mem = signals.deviceMemory ?? nav?.deviceMemory ?? 8;
  const dpr = signals.dpr ?? (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
  const saveData = signals.saveData ?? Boolean(nav?.connection?.saveData);
  const renderer = signals.gpuRenderer ?? "";
  const p95 = signals.p95Ms ?? 16.67;

  if (saveData || cores <= 2 || mem <= 2 || SOFTWARE_OR_LOW_GPU_RE.test(renderer) || p95 > 24) {
    return "low";
  }
  if (cores <= 4 || mem <= 4 || p95 > 20 || (dpr > 2 && cores <= 6)) {
    return "medium";
  }
  return "high";
}
