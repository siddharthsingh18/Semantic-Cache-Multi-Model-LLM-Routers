import { useEffect, useRef, useState } from "react";
import { motionClock } from "./motionClock";
import { DEFAULT_SPRING_PRESETS, type SpringState, stepSpringValue } from "./motionLanguage";

/**
 * Critically damped numeric spring morpher (zeta ~ 1.0, zero overshoot).
 * Starts synchronously at the initial target on mount and smoothly interpolates
 * subsequent updates via the shared MotionClock. Immediately snaps when reduced.
 */
export function useMorphNumbers(
  clockId: string,
  targets: readonly number[],
  reducedMotion: boolean,
): number[] {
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

    const alreadySettled = stateRef.current.every(
      (s, i) => Math.abs(s.value - nextTargets[i]) < 0.0005 && Math.abs(s.velocity) < 0.001,
    );
    if (alreadySettled) return;

    const spec = DEFAULT_SPRING_PRESETS.number;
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
          const nextState = stepSpringValue(stateRef.current[i], goal[i], spec, dtSec);
          stateRef.current[i] = nextState;
          steppedArr[i] = nextState.value;
          if (Math.abs(nextState.value - goal[i]) > 0.0005 || Math.abs(nextState.velocity) > 0.001) {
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
  }, [clockId, targetSig, reducedMotion]);

  if (reducedMotion || values.length !== targets.length) {
    return [...targets];
  }
  return values;
}
