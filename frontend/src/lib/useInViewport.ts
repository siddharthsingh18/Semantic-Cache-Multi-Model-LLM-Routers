import { type RefObject, useEffect, useState } from "react";

/**
 * Tracks whether the referenced element intersects the viewport.
 * Falls back to `true` when IntersectionObserver is unavailable (e.g., SSR/tests).
 */
export function useInViewport(ref: RefObject<Element | null>, rootMargin = "40px"): boolean {
  const [inView, setInView] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.length > 0) {
          setInView(entries[0].isIntersecting);
        }
      },
      { rootMargin, threshold: 0.01 },
    );

    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [ref, rootMargin]);

  return inView;
}
