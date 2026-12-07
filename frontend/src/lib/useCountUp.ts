import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "./useReducedMotion";

const P1X = 0.22;
const P1Y = 1;
const P2X = 0.36;
const P2Y = 1;

function sampleCubic(a: number, b: number, t: number): number {
  const inv = 1 - t;
  return 3 * inv * inv * t * a + 3 * inv * t * t * b + t * t * t;
}

/**
 * Evaluates the canonical motion curve cubic-bezier(0.22, 1, 0.36, 1) at progress x in [0, 1].
 */
function easeStandardCurve(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let low = 0;
  let high = 1;
  let mid = x;
  for (let i = 0; i < 8; i++) {
    mid = (low + high) * 0.5;
    const est = sampleCubic(P1X, P2X, mid);
    if (est < x) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return sampleCubic(P1Y, P2Y, mid);
}

/**
 * Counts a numeric display value up to `target` over `durationMs` (default 700 ms)
 * using the canonical cubic-bezier(0.22, 1, 0.36, 1) curve, jumping immediately when
 * reduced motion is requested.
 */
export function useCountUp(target: number, durationMs = 700): number {
  const reducedMotion = useReducedMotion();
  const [display, setDisplay] = useState<number>(() => (reducedMotion ? target : 0));
  const currentRef = useRef<number>(reducedMotion ? target : 0);

  useEffect(() => {
    if (reducedMotion || durationMs <= 0) {
      currentRef.current = target;
      setDisplay(target);
      return;
    }

    const from = currentRef.current;
    if (from === target) {
      return;
    }

    let rafId = 0;
    const start = performance.now();

    const step = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = easeStandardCurve(progress);
      const nextValue = from + (target - from) * eased;
      currentRef.current = nextValue;
      setDisplay(nextValue);
      if (progress < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        currentRef.current = target;
        setDisplay(target);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [target, durationMs, reducedMotion]);

  return display;
}
