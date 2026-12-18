import {
  intersectRaySphere,
  quatFromAxisAngle,
  quatMultiply,
  quatNormalize,
  QUAT_IDENTITY,
  type Quat,
  type Vec3,
} from "./orbMath";
import { spawnOrbRipple, type OrbSimulationState } from "./orbSimulation";

export const MAX_ORB_TILT_RAD = (12 * Math.PI) / 180;
export const DRAG_VELOCITY_WINDOW_MS = 80;

export interface DragSample {
  x: number;
  y: number;
  t: number;
}

export function computeHoverTiltQuat(nx: number, ny: number): Quat {
  const clampedX = Math.max(-1, Math.min(1, nx));
  const clampedY = Math.max(-1, Math.min(1, ny));
  const yaw = clampedX * MAX_ORB_TILT_RAD;
  const pitch = clampedY * MAX_ORB_TILT_RAD;
  const qy = quatFromAxisAngle(0, 1, 0, yaw);
  const qx = quatFromAxisAngle(1, 0, 0, pitch);
  return quatNormalize(quatMultiply(qy, qx));
}

export function applyOrbDragDelta(spinQuat: Quat, dx: number, dy: number, sizePx: number): Quat {
  const radPerPx = 2.4 / Math.max(80, sizePx);
  const qy = quatFromAxisAngle(0, 1, 0, dx * radPerPx);
  const qx = quatFromAxisAngle(1, 0, 0, dy * radPerPx);
  return quatNormalize(quatMultiply(qy, quatMultiply(qx, spinQuat)));
}

export function computeReleaseSpinVelocity(
  samples: readonly DragSample[],
  nowMs: number,
  sizePx: number,
): { vx: number; vy: number } {
  const recent = samples.filter((s) => nowMs - s.t <= DRAG_VELOCITY_WINDOW_MS);
  if (recent.length < 2) return { vx: 0, vy: 0 };
  const first = recent[0];
  const last = recent[recent.length - 1];
  const dtSec = Math.max(0.012, (last.t - first.t) / 1000);
  const radPerPx = 2.4 / Math.max(80, sizePx);
  const vx = ((last.x - first.x) * radPerPx) / dtSec;
  const vy = ((last.y - first.y) * radPerPx) / dtSec;
  return {
    vx: Math.max(-6, Math.min(6, vx)),
    vy: Math.max(-6, Math.min(6, vy)),
  };
}

export function tryTapRipple(
  sim: OrbSimulationState,
  ndcX: number,
  ndcY: number,
  onTap?: (pt: Vec3) => void,
): Vec3 | null {
  const totalQuat = quatNormalize(quatMultiply(sim.tiltQuat, sim.spinQuat));
  const hit = intersectRaySphere(ndcX, ndcY, 2.85, 0.45, 1.0, totalQuat);
  if (!hit) return null;
  spawnOrbRipple(sim, hit, 2, 0.95);
  onTap?.(hit);
  return hit;
}

export function handleOrbKeyAction(
  sim: OrbSimulationState,
  key: string,
  onTap?: (pt: Vec3) => void,
): boolean {
  const step = 0.16;
  if (key === "ArrowLeft") {
    sim.spinQuat = quatNormalize(quatMultiply(quatFromAxisAngle(0, 1, 0, -step), sim.spinQuat));
    sim.lastInteractionSec = sim.timeSec;
    return true;
  }
  if (key === "ArrowRight") {
    sim.spinQuat = quatNormalize(quatMultiply(quatFromAxisAngle(0, 1, 0, step), sim.spinQuat));
    sim.lastInteractionSec = sim.timeSec;
    return true;
  }
  if (key === "ArrowUp") {
    sim.spinQuat = quatNormalize(quatMultiply(quatFromAxisAngle(1, 0, 0, -step), sim.spinQuat));
    sim.lastInteractionSec = sim.timeSec;
    return true;
  }
  if (key === "ArrowDown") {
    sim.spinQuat = quatNormalize(quatMultiply(quatFromAxisAngle(1, 0, 0, step), sim.spinQuat));
    sim.lastInteractionSec = sim.timeSec;
    return true;
  }
  if (key === " " || key === "Spacebar") {
    tryTapRipple(sim, 0, 0, onTap);
    sim.lastInteractionSec = sim.timeSec;
    return true;
  }
  if (key === "Escape") {
    sim.spinQuat = QUAT_IDENTITY;
    sim.tiltTargetQuat = QUAT_IDENTITY;
    sim.spinVelX = 0;
    sim.spinVelY = 0;
    sim.lastInteractionSec = -10;
    return true;
  }
  return false;
}
