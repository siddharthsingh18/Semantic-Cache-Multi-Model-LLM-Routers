import { useEffect, useState } from "react";
import { useMotionMode } from "./motionStore";

export function useMediaQuery(query: string, defaultMatches = false): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return defaultMatches;
    }
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mql = window.matchMedia(query);
    setMatches(mql.matches);
    const onChange = (event: MediaQueryListEvent) => {
      setMatches(event.matches);
    };
    mql.addEventListener("change", onChange);
    return () => {
      mql.removeEventListener("change", onChange);
    };
  }, [query]);

  return matches;
}

/**
 * Resolves effective reduced-motion state from Settings override (Full, Reduced, Off),
 * falling back seamlessly to OS `(prefers-reduced-motion: reduce)` when unset.
 */
export function useReducedMotion(fallback = false): boolean {
  const mode = useMotionMode();
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return fallback;
  }
  return mode !== "full";
}
