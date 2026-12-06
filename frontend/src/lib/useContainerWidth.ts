import { type RefObject, useEffect, useState } from "react";

export function useContainerWidth(ref: RefObject<HTMLElement | null>, fallbackWidth = 560): number {
  const [width, setWidth] = useState<number>(fallbackWidth);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const measure = () => {
      const next = el.clientWidth;
      if (next > 0) {
        setWidth(next);
      }
    };

    measure();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    let rafId = 0;
    const observer = new ResizeObserver((entries) => {
      const entry = entries.at(0);
      if (!entry) return;
      const nextWidth = Math.round(entry.contentRect.width);
      if (nextWidth <= 0) return;

      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        setWidth(nextWidth);
      });
    });

    observer.observe(el);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [ref]);

  return width;
}
