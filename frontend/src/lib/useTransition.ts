import { useCallback } from "react";
import { useReducedMotion } from "./useMediaQuery";
import {
  runViewTransition,
  supportsViewTransition,
  type TransitionRunResult,
} from "./viewTransitions";

export function useTransition() {
  const reducedMotion = useReducedMotion();

  const startTransition = useCallback(
    (applyUpdate: () => void): TransitionRunResult => runViewTransition(applyUpdate, reducedMotion),
    [reducedMotion],
  );

  return {
    startTransition,
    reducedMotion,
    isViewTransitionSupported: supportsViewTransition(),
  };
}
