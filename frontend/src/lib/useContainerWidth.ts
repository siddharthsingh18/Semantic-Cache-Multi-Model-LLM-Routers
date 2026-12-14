import { type RefObject, useEffect, useState } from "react";

export function useContainerWidth(ref: RefObject<HTMLElement | null>, fallbackWidth = 520): number {
  const [width, setWidth] = useState(fallbackWidth);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof window === "undefined") return;

    const measure = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setWidth(next);
    };

    measure();

    if (typeof window.ResizeObserver !== "function") return;
    const ro = new window.ResizeObserver(() => {
      measure();
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, [ref]);

  return width;
}
