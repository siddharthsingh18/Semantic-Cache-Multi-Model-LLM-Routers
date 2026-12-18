import {
  quatFromAxisAngle,
  quatMultiply,
  quatNormalize,
  QUAT_IDENTITY,
  quatToMat3,
  stepQuatCriticallyDamped,
  type Quat,
  type Vec3,
} from "./orbMath";
import type {
  OrbFrameUniforms,
  OrbPaletteUniforms,
  OrbRippleUniform,
} from "../components/orbRenderer";
import { mapSignalsToOrbTargets, type OrbEventType } from "./orbSignalsCore";

export interface OrbSimInputs {
  requestRate: number;
  hitRate: number;
  shimmerLoad: number;
  idleBreathRate: number;
  idleNoiseSpeed: number;
  noiseScale: number;
  wobble: number;
  pointSize: number;
  dprScale: number;
  bloom: number;
  rippleSpeed: number;
  rippleWidth: number;
  rippleLife: number;
  rimStrength: number;
  palette: OrbPaletteUniforms;
}

export interface OrbSimulationState {
  timeSec: number;
  breathPhase: number;
  breathRate: number;
  breathRateVel: number;
  noiseSpeed: number;
  noiseSpeedVel: number;
  hitBias: number;
  hitBiasVel: number;
  shimmer: number;
  crackAge: number; // >= 0 while decaying over 450 ms, -1 idle
  largeAge: number; // >= 0 while easing 400 ms up + 900 ms down, -1 idle
  errorAge: number; // >= 0 while easing 300 ms up + 600 ms down, -1 idle
  nextRippleSlot: number;
  ripples: [OrbRippleUniform, OrbRippleUniform, OrbRippleUniform, OrbRippleUniform];
  spinQuat: Quat;
  tiltQuat: Quat;
  tiltTargetQuat: Quat;
  tiltVel: [number, number, number];
  restVel: [number, number, number];
  spinVelX: number;
  spinVelY: number;
  dragging: boolean;
  lastInteractionSec: number;
  lightDir: [number, number, number];
  lightTarget: [number, number, number];
  lightVel: [number, number, number];
}

export function createInitialOrbSim(inputs: OrbSimInputs): OrbSimulationState {
  const zeroRipple = (): OrbRippleUniform => ({
    origin: [0, 0, 1],
    startTime: -10,
    strength: 0,
    colorIndex: 0,
  });
  return {
    timeSec: 0,
    breathPhase: 0,
    breathRate: inputs.idleBreathRate,
    breathRateVel: 0,
    noiseSpeed: inputs.idleNoiseSpeed,
    noiseSpeedVel: 0,
    hitBias: 0,
    hitBiasVel: 0,
    shimmer: 0,
    crackAge: -1,
    largeAge: -1,
    errorAge: -1,
    nextRippleSlot: 0,
    ripples: [zeroRipple(), zeroRipple(), zeroRipple(), zeroRipple()],
    spinQuat: QUAT_IDENTITY,
    tiltQuat: QUAT_IDENTITY,
    tiltTargetQuat: QUAT_IDENTITY,
    tiltVel: [0, 0, 0],
    restVel: [0, 0, 0],
    spinVelX: 0,
    spinVelY: 0,
    dragging: false,
    lastInteractionSec: -10,
    lightDir: [0.42, 0.55, 0.72],
    lightTarget: [0.42, 0.55, 0.72],
    lightVel: [0, 0, 0],
  };
}

function randomFrontHemispherePoint(): Vec3 {
  const z = 0.25 + Math.random() * 0.72;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  const theta = Math.random() * Math.PI * 2;
  return [Math.cos(theta) * r, Math.sin(theta) * r, z];
}

function easeSmooth01(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

function stepCD(
  val: number,
  vel: number,
  goal: number,
  omega: number,
  dt: number,
): [number, number] {
  const err = val - goal;
  const exp = Math.exp(-omega * dt);
  const c = vel + omega * err;
  return [goal + (err + c * dt) * exp, (vel - c * omega * dt) * exp];
}

export function spawnOrbRipple(
  sim: OrbSimulationState,
  origin: Vec3,
  colorIndex: number,
  strength: number,
): void {
  const idx = sim.nextRippleSlot;
  sim.nextRippleSlot = (idx + 1) % 4;
  sim.ripples[idx] = { origin, startTime: sim.timeSec, strength, colorIndex };
}

export function triggerOrbSimEvent(sim: OrbSimulationState, type: OrbEventType): void {
  if (type === "cache_hit") {
    spawnOrbRipple(sim, randomFrontHemispherePoint(), 0, 0.9);
  } else if (type === "guard_block") {
    sim.crackAge = 0;
    spawnOrbRipple(sim, randomFrontHemispherePoint(), 1, 0.85);
  } else if (type === "large_call") {
    sim.largeAge = 0;
  } else if (type === "error") {
    sim.errorAge = 0;
  }
}

export function stepOrbSimulation(
  sim: OrbSimulationState,
  inputs: OrbSimInputs,
  dtSec: number,
): OrbFrameUniforms {
  const dt = Math.min(0.05, Math.max(0.0005, dtSec));
  sim.timeSec += dt;

  const targets = mapSignalsToOrbTargets(
    inputs.requestRate,
    inputs.hitRate,
    inputs.idleBreathRate,
    inputs.idleNoiseSpeed,
  );
  [sim.breathRate, sim.breathRateVel] = stepCD(
    sim.breathRate,
    sim.breathRateVel,
    targets.breathRate,
    5.5,
    dt,
  );
  [sim.noiseSpeed, sim.noiseSpeedVel] = stepCD(
    sim.noiseSpeed,
    sim.noiseSpeedVel,
    targets.noiseSpeed,
    4.5,
    dt,
  );
  [sim.hitBias, sim.hitBiasVel] = stepCD(sim.hitBias, sim.hitBiasVel, targets.hitBias, 3.2, dt);
  [sim.shimmer] = stepCD(sim.shimmer, 0, inputs.shimmerLoad, 6.0, dt);

  sim.breathPhase += dt * sim.breathRate * Math.PI * 2;

  let crack = 0;
  if (sim.crackAge >= 0) {
    sim.crackAge += dt;
    crack = sim.crackAge < 0.45 ? 1 - easeSmooth01(sim.crackAge / 0.45) : 0;
    if (sim.crackAge >= 0.45) sim.crackAge = -1;
  }

  let swell = 0;
  if (sim.largeAge >= 0) {
    sim.largeAge += dt;
    if (sim.largeAge < 0.4) swell = easeSmooth01(sim.largeAge / 0.4);
    else if (sim.largeAge < 1.3) swell = 1 - easeSmooth01((sim.largeAge - 0.4) / 0.9);
    else sim.largeAge = -1;
  }

  let errorDim = 0;
  if (sim.errorAge >= 0) {
    sim.errorAge += dt;
    if (sim.errorAge < 0.3) errorDim = 0.35 * easeSmooth01(sim.errorAge / 0.3);
    else if (sim.errorAge < 0.9) errorDim = 0.35 * (1 - easeSmooth01((sim.errorAge - 0.3) / 0.6));
    else sim.errorAge = -1;
  }

  if (!sim.dragging) {
    const damp = Math.pow(0.5, dt / 0.6); // 600 ms half-life inertia
    sim.spinVelX *= damp;
    sim.spinVelY *= damp;
    if (Math.abs(sim.spinVelX) > 0.001 || Math.abs(sim.spinVelY) > 0.001) {
      const qy = quatFromAxisAngle(0, 1, 0, sim.spinVelX * dt);
      const qx = quatFromAxisAngle(1, 0, 0, sim.spinVelY * dt);
      sim.spinQuat = quatNormalize(quatMultiply(qy, quatMultiply(qx, sim.spinQuat)));
    }
    if (sim.timeSec - sim.lastInteractionSec >= 3.0) {
      sim.spinQuat = stepQuatCriticallyDamped(sim.spinQuat, QUAT_IDENTITY, sim.restVel, 3.0, dt);
    }
  }

  sim.tiltQuat = stepQuatCriticallyDamped(sim.tiltQuat, sim.tiltTargetQuat, sim.tiltVel, 9.5, dt);
  for (let i = 0; i < 3; i += 1) {
    [sim.lightDir[i], sim.lightVel[i]] = stepCD(
      sim.lightDir[i],
      sim.lightVel[i],
      sim.lightTarget[i],
      4.2,
      dt,
    );
  }
  const lLen = Math.hypot(sim.lightDir[0], sim.lightDir[1], sim.lightDir[2]) || 1;
  const normLight: [number, number, number] = [
    sim.lightDir[0] / lLen,
    sim.lightDir[1] / lLen,
    sim.lightDir[2] / lLen,
  ];

  const totalQuat = quatNormalize(quatMultiply(sim.tiltQuat, sim.spinQuat));
  return {
    timeSec: sim.timeSec,
    breathPhase: sim.breathPhase,
    breathRate: sim.breathRate,
    noiseScale: inputs.noiseScale,
    noiseSpeed: sim.noiseSpeed,
    wobble: inputs.wobble,
    pointSize: inputs.pointSize,
    dprScale: inputs.dprScale,
    bloom: inputs.bloom,
    rippleSpeed: inputs.rippleSpeed,
    rippleWidth: inputs.rippleWidth,
    rippleLife: inputs.rippleLife,
    rimStrength: inputs.rimStrength,
    hitBias: sim.hitBias,
    swell,
    crack,
    errorDim,
    shimmer: sim.shimmer,
    rotationMat3: quatToMat3(totalQuat),
    lightDir: normLight,
    ripples: [...sim.ripples] as OrbFrameUniforms["ripples"],
    palette: inputs.palette,
  };
}
