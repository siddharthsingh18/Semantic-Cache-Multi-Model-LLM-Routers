import { useMediaQuery } from "./useMediaQuery";

/**
 * Tracks the user's `prefers-reduced-motion: reduce` setting dynamically.
 */
export function useReducedMotion(fallback = false): boolean {
  return useMediaQuery("(prefers-reduced-motion: reduce)", fallback);
}
