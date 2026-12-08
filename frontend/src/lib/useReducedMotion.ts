import { useMediaQuery } from "./useMediaQuery";
import { getMotionPreference, subscribeMotion } from "./motionStore";
import { useEffect, useSyncExternalStore } from "react";

/**
 * Tracks effective reduced motion state: explicit Settings Motion override
 * (Full, Reduced, Off) takes precedence over OS `prefers-reduced-motion: reduce`.
 */
export function useReducedMotion(fallback = false): boolean {
  const preference = useSyncExternalStore(
    subscribeMotion,
    getMotionPreference,
    getMotionPreference,
  );
  const osReduced = useMediaQuery("(prefers-reduced-motion: reduce)", fallback);

  const reduced = preference === "system" ? osReduced : preference !== "full";

  useEffect(() => {
    if (typeof document !== "undefined") {
      const mode = preference === "system" ? (osReduced ? "reduced" : "full") : preference;
      document.documentElement.dataset.motion = mode;
      document.documentElement.dataset.motionPreference = preference;
    }
  }, [osReduced, preference]);

  return reduced;
}
