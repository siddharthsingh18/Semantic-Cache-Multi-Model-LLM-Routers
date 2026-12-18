import { type CSSProperties, type RefObject, useLayoutEffect, useRef, useState } from "react";

export interface GlidingIndicatorState {
  style: CSSProperties;
  ready: boolean;
  stretching: "x" | "y" | "none";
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
  const [stretching, setStretching] = useState<"x" | "y" | "none">("none");
  const prevBoxRef = useRef<{ x: number; y: number; idx: number } | null>(null);
  const clearTimerRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      if (activeIndex < 0) {
        setBox((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      const el = itemRefs.current?.[activeIndex];
      if (!el) return;
      const nx = el.offsetLeft;
      const ny = el.offsetTop;
      const prev = prevBoxRef.current;

      if (prev && prev.idx !== activeIndex) {
        const dx = Math.abs(nx - prev.x);
        const dy = Math.abs(ny - prev.y);
        if (dx > 2 || dy > 2) {
          setStretching(dx >= dy ? "x" : "y");
          if (clearTimerRef.current !== null) window.clearTimeout(clearTimerRef.current);
          clearTimerRef.current = window.setTimeout(() => {
            setStretching("none");
            clearTimerRef.current = null;
          }, 150);
        }
      }
      prevBoxRef.current = { x: nx, y: ny, idx: activeIndex };

      setBox({
        x: nx,
        y: ny,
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
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex, containerRef, itemRefs, ...layoutDeps]);

  const stretchTransform =
    stretching === "x"
      ? " scale(1.11, 0.92)"
      : stretching === "y"
        ? " scale(0.92, 1.11)"
        : " scale(1)";

  const style: CSSProperties = {
    transform: `translate3d(${String(box.x)}px, ${String(box.y)}px, 0)${stretchTransform}`,
    opacity: box.ready ? 1 : 0,
    ...(box.w > 0 ? { width: `${String(box.w)}px` } : {}),
    ...(box.h > 0 ? { height: `${String(box.h)}px` } : {}),
  };

  return { style, ready: box.ready, stretching };
}
