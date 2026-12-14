import { type CSSProperties, type RefObject, useLayoutEffect, useState } from "react";

export interface GlidingIndicatorState {
  style: CSSProperties;
  ready: boolean;
}

export function useGlidingIndicator(
  itemRefs: RefObject<Array<HTMLElement | null>>,
  containerRef: RefObject<HTMLElement | null>,
  activeIndex: number,
  layoutDeps: ReadonlyArray<unknown> = [],
): GlidingIndicatorState {
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number; ready: boolean }>({
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    ready: false,
  });

  useLayoutEffect(() => {
    const measure = () => {
      if (activeIndex < 0) {
        setBox((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      const el = itemRefs.current?.[activeIndex];
      if (!el) return;
      setBox({
        x: el.offsetLeft,
        y: el.offsetTop,
        w: el.offsetWidth,
        h: el.offsetHeight,
        ready: true,
      });
    };

    measure();

    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => {
      observer.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex, containerRef, itemRefs, ...layoutDeps]);

  const style: CSSProperties = {
    transform: `translate3d(${String(box.x)}px, ${String(box.y)}px, 0)`,
    opacity: box.ready ? 1 : 0,
    ...(box.w > 0 ? { width: `${String(box.w)}px` } : {}),
    ...(box.h > 0 ? { height: `${String(box.h)}px` } : {}),
  };

  return { style, ready: box.ready };
}
