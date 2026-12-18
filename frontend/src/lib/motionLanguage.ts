export type SpringPresetKey = "snappy" | "smooth" | "soft" | "number";

export interface SpringSpec {
  readonly key: SpringPresetKey;
  readonly label: string;
  readonly usage: string;
  readonly stiffness: number;
  readonly damping: number;
  readonly mass: number;
}

/**
 * Physical motion presets derived from light passing through Oriel's prism:
 * light beams react briskly while physical glass surfaces carry calm mass.
 */
export const DEFAULT_SPRING_PRESETS: Record<SpringPresetKey, SpringSpec> = {
  snappy: {
    key: "snappy",
    label: "Snappy",
    usage: "Taps, toggles, switches, chip pills",
    stiffness: 520,
    damping: 32,
    mass: 0.75,
  },
  smooth: {
    key: "smooth",
    label: "Smooth",
    usage: "Panels, cards, bottom sheets, drawers",
    stiffness: 340,
    damping: 30,
    mass: 1.0,
  },
  soft: {
    key: "soft",
    label: "Soft",
    usage: "Hero crystal prism, large spatial containers",
    stiffness: 180,
    damping: 22,
    mass: 1.35,
  },
  number: {
    key: "number",
    label: "Critically Damped",
    usage: "Numeric readouts, beam shares (zero overshoot)",
    stiffness: 260,
    // 2 * sqrt(260 * 1) = 32.249 -> dampingRatio ~ 1.000
    damping: 32.25,
    mass: 1.0,
  },
} as const;

export const FIXED_TIMINGS = {
  tapMs: 150,
  changeMs: 300,
  heroMs: 700,
  exitRatio: 0.6,
  exitTapMs: 90,
  exitChangeMs: 180,
  exitHeroMs: 420,
  staggerMs: 50,
  maxStaggerItems: 8,
  parentLeadMs: 40,
  cubicBezier: [0.22, 1, 0.36, 1] as const,
} as const;

export function computeDampingRatio(
  spec: Pick<SpringSpec, "stiffness" | "damping" | "mass">,
): number {
  const critical = 2 * Math.sqrt(Math.max(1, spec.stiffness) * Math.max(0.05, spec.mass));
  return Number((spec.damping / critical).toFixed(3));
}

export function getExitDurationMs(entranceMs: number): number {
  return Math.max(60, Math.round(entranceMs * FIXED_TIMINGS.exitRatio));
}

export function getStaggerDelayMs(
  index: number,
  options: { denseTable?: boolean; childOfAnimatedParent?: boolean } = {},
): number {
  if (options.denseTable) return 0;
  const clampedIdx = Math.max(0, Math.min(FIXED_TIMINGS.maxStaggerItems - 1, Math.floor(index)));
  const lead = options.childOfAnimatedParent ? FIXED_TIMINGS.parentLeadMs : 0;
  return lead + clampedIdx * FIXED_TIMINGS.staggerMs;
}

export interface SpringState {
  value: number;
  velocity: number;
}

/** Sub-stepped semi-implicit spring solver invariant to frame rate. */
export function stepSpringValue(
  state: SpringState,
  target: number,
  spec: Pick<SpringSpec, "stiffness" | "damping" | "mass">,
  dtSec: number,
): SpringState {
  const clampedDt = Math.min(0.05, Math.max(0.0005, dtSec));
  const steps = clampedDt > 0.012 ? 3 : 2;
  const h = clampedDt / steps;
  let value = state.value;
  let velocity = state.velocity;
  const mass = Math.max(0.1, spec.mass);

  for (let i = 0; i < steps; i += 1) {
    const force = -spec.stiffness * (value - target) - spec.damping * velocity;
    velocity += (force / mass) * h;
    value += velocity * h;
  }

  return { value, velocity };
}

export function applySpringTokensToRoot(presets: Record<SpringPresetKey, SpringSpec>): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  for (const key of Object.keys(presets) as SpringPresetKey[]) {
    const s = presets[key];
    root.style.setProperty(`--spring-${key}-stiffness`, String(s.stiffness));
    root.style.setProperty(`--spring-${key}-damping`, String(s.damping));
    root.style.setProperty(`--spring-${key}-mass`, String(s.mass));
  }
}
