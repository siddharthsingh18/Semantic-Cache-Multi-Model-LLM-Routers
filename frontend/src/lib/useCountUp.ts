import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "./useMediaQuery";

export function useCountUp(target: number, durationMs = 700): number {
  const reducedMotion = useReducedMotion();
  const [value, setValue] = useState<number>(() => (reducedMotion ? target : 0));
  const currentRef = useRef<number>(reducedMotion ? target : 0);

  useEffect(() => {
    currentRef.current = value;
  }, [value]);

  useEffect(() => {
    if (reducedMotion || durationMs <= 0 || typeof window === "undefined") {
      currentRef.current = target;
      setValue(target);
      return;
    }

    const from = currentRef.current;
    if (Math.abs(target - from) < 1e-6) {
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = Math.max(0, now - startTime);
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = from + (target - from) * eased;
      currentRef.current = next;
      setValue(next);
      if (t < 1) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [target, durationMs, reducedMotion]);

  return reducedMotion ? target : value;
}
