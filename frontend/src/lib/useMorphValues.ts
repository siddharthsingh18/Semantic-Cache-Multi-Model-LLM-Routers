import { useEffect, useRef, useState } from "react";
import { motionClock } from "./motionClock";
import { DEFAULT_SPRING_PRESETS, type SpringState, stepSpringValue } from "./motionLanguage";

export interface MorphOptions {
  /** Skip animation when relative delta across all channels is below this fraction (default 0.01 = 1%). */
  minRelChange?: number;
  /** Optional pixel projection scale (`maxPx / maxVal`) to skip changes strictly under `minPxChange`. */
  valueToPxScale?: number;
  /** Pixel deadband threshold (default 1.0 px). */
  minPxChange?: number;
  /** Optional staggered stiffness taper per index (ms feel, e.g. 0.06 slows later bars slightly). */
  staggerFactor?: number;
}

/**
 * Resamples an arbitrary-length numeric series onto a fixed number of evenly spaced
 * samples using linear interpolation so SVG line paths morph point-by-point.
 */
export function resampleSeries(series: readonly number[], targetCount: number): number[] {
  const n = series.length;
  if (n === 0 || targetCount <= 0) return [];
  if (n === 1) return new Array<number>(targetCount).fill(series[0]);
  if (targetCount === 1) return [series[n - 1]];

  const out = new Array<number>(targetCount);
  for (let i = 0; i < targetCount; i += 1) {
    const pos = (i / (targetCount - 1)) * (n - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(n - 1, lo + 1);
    const frac = pos - lo;
    out[i] = series[lo] * (1 - frac) + series[hi] * frac;
  }
  return out;
}

/**
 * Critically damped numeric spring morpher (zeta ~ 1.0, zero overshoot).
 * Respects a 1 px / 1% change threshold so imperceptible noise updates snap cleanly.
 */
export function useMorphNumbers(
  clockId: string,
  targets: readonly number[],
  reducedMotion: boolean,
  options: MorphOptions = {},
): number[] {
  const minRel = options.minRelChange ?? 0.01;
  const pxScale = options.valueToPxScale;
  const minPx = options.minPxChange ?? 1.0;
  const staggerFactor = options.staggerFactor ?? 0;

  const [values, setValues] = useState<number[]>(() => [...targets]);
  const stateRef = useRef<SpringState[]>(targets.map((v) => ({ value: v, velocity: 0 })));
  const targetsRef = useRef<readonly number[]>(targets);
  targetsRef.current = targets;

  const targetSig = targets.map((v) => (Number.isFinite(v) ? v.toFixed(4) : "0")).join("|");

  useEffect(() => {
    const nextTargets = targetsRef.current;
    if (reducedMotion || nextTargets.length === 0) {
      stateRef.current = nextTargets.map((v) => ({ value: v, velocity: 0 }));
      setValues([...nextTargets]);
      return;
    }

    if (stateRef.current.length !== nextTargets.length) {
      stateRef.current = nextTargets.map((v) => ({ value: v, velocity: 0 }));
      setValues([...nextTargets]);
      return;
    }

    const peakVal = Math.max(
      1e-6,
      ...nextTargets.map((v) => Math.abs(v)),
      ...stateRef.current.map((s) => Math.abs(s.value)),
    );
    let maxDelta = 0;
    for (let i = 0; i < nextTargets.length; i += 1) {
      maxDelta = Math.max(maxDelta, Math.abs(nextTargets[i] - stateRef.current[i].value));
    }

    const relDelta = maxDelta / peakVal;
    const pxDelta = pxScale !== undefined && pxScale > 0 ? maxDelta * pxScale : maxDelta * 200;

    // Deadband rule: updates smaller than 1 px or 1% do not animate
    if (maxDelta < 0.0005 || (relDelta < minRel && pxDelta < minPx)) {
      stateRef.current = nextTargets.map((v) => ({ value: v, velocity: 0 }));
      setValues([...nextTargets]);
      return;
    }

    const baseSpec = DEFAULT_SPRING_PRESETS.number;
    const unsub = motionClock.subscribe({
      id: clockId,
      phase: "update",
      priority: 65,
      tick: (dtSec) => {
        const goal = targetsRef.current;
        if (stateRef.current.length !== goal.length) {
          stateRef.current = goal.map((v) => ({ value: v, velocity: 0 }));
          setValues([...goal]);
          return false;
        }
        let moving = false;
        const steppedArr = new Array<number>(goal.length);
        for (let i = 0; i < goal.length; i += 1) {
          const idxScale = staggerFactor > 0 ? Math.max(0.58, 1 - i * staggerFactor) : 1;
          const spec =
            idxScale === 1
              ? baseSpec
              : {
                  stiffness: baseSpec.stiffness * idxScale,
                  damping: 2 * Math.sqrt(baseSpec.stiffness * idxScale * baseSpec.mass),
                  mass: baseSpec.mass,
                };
          const nextState = stepSpringValue(stateRef.current[i], goal[i], spec, dtSec);
          stateRef.current[i] = nextState;
          steppedArr[i] = nextState.value;
          if (
            Math.abs(nextState.value - goal[i]) > 0.0004 ||
            Math.abs(nextState.velocity) > 0.001
          ) {
            moving = true;
          }
        }
        setValues(steppedArr);
        if (!moving) {
          stateRef.current = goal.map((v) => ({ value: v, velocity: 0 }));
          setValues([...goal]);
        }
        return moving;
      },
    });

    return () => {
      unsub();
    };
  }, [clockId, targetSig, reducedMotion, minRel, pxScale, minPx, staggerFactor]);

  if (reducedMotion || values.length !== targets.length) {
    return [...targets];
  }
  return values;
}
