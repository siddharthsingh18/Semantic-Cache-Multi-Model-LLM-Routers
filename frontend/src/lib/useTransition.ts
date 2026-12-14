import { type RefObject, useCallback, useEffect, useState } from "react";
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

/**
 * Scroll-driven card entrance fallback via IntersectionObserver on engines without CSS animation-timeline.
 */
export function useScrollReveal(ref: RefObject<HTMLElement | null>): boolean {
  const reducedMotion = useReducedMotion();
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!el || reducedMotion || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    if (typeof CSS !== "undefined" && CSS.supports?.("animation-timeline", "view()")) {
      setVisible(true);
      return;
    }

    const rect = el.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.96) {
      setVisible(true);
      return;
    }

    setVisible(false);
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.08 },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [ref, reducedMotion]);

  return visible;
}
