import { type CSSProperties, useCallback, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "./useReducedMotion";

interface IndicatorBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MOTION_DURATION_MS = 300;
const MOTION_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

/**
 * Tracks an active element inside a relative tablist/nav container and smoothly
 * glides a GPU-composited glass pill between tabs using transform only (never
 * animating width, height, top, or left).
 */
export function useGlidingIndicator(activeIndex: number) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const indicatorRef = useRef<HTMLSpanElement | null>(null);
  const itemRefs = useRef<Array<HTMLElement | null>>([]);
  const prevBoxRef = useRef<IndicatorBox | null>(null);
  const animRef = useRef<Animation | null>(null);
  const [box, setBox] = useState<IndicatorBox | null>(null);
  const reducedMotion = useReducedMotion();

  const readBox = useCallback((): IndicatorBox | null => {
    const el = activeIndex >= 0 ? itemRefs.current[activeIndex] : null;
    if (!el) return null;
    const next: IndicatorBox = {
      x: el.offsetLeft,
      y: el.offsetTop,
      w: el.offsetWidth,
      h: el.offsetHeight,
    };
    if (next.w <= 0 || next.h <= 0) return null;
    return next;
  }, [activeIndex]);

  useLayoutEffect(() => {
    const next = readBox();
    setBox(next);
    if (!next) {
      prevBoxRef.current = null;
      return;
    }

    const prev = prevBoxRef.current;
    prevBoxRef.current = next;
    const indicatorEl = indicatorRef.current;
    if (!indicatorEl || !prev) return;

    const changed =
      Math.abs(prev.x - next.x) > 0.5 ||
      Math.abs(prev.y - next.y) > 0.5 ||
      Math.abs(prev.w - next.w) > 0.5 ||
      Math.abs(prev.h - next.h) > 0.5;
    if (!changed) return;

    animRef.current?.cancel();
    if (typeof indicatorEl.animate !== "function") return;

    if (reducedMotion) {
      animRef.current = indicatorEl.animate([{ opacity: 0.7 }, { opacity: 1 }], {
        duration: 150,
        easing: MOTION_EASING,
      });
      return;
    }

    const sx = prev.w / next.w;
    const sy = prev.h / next.h;
    animRef.current = indicatorEl.animate(
      [
        {
          transform: `translate3d(${String(prev.x)}px, ${String(prev.y)}px, 0) scale(${String(sx)}, ${String(sy)})`,
        },
        {
          transform: `translate3d(${String(next.x)}px, ${String(next.y)}px, 0) scale(1, 1)`,
        },
      ],
      {
        duration: MOTION_DURATION_MS,
        easing: MOTION_EASING,
      },
    );
  }, [activeIndex, readBox, reducedMotion]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const next = readBox();
      setBox(next);
      if (next) {
        prevBoxRef.current = next;
      }
    });
    ro.observe(container);
    return () => {
      ro.disconnect();
      animRef.current?.cancel();
    };
  }, [readBox]);

  const setItemRef = useCallback((index: number, el: HTMLElement | null) => {
    itemRefs.current[index] = el;
  }, []);

  const indicatorStyle: CSSProperties = box
    ? {
        width: `${String(box.w)}px`,
        height: `${String(box.h)}px`,
        transform: `translate3d(${String(box.x)}px, ${String(box.y)}px, 0)`,
        opacity: 1,
      }
    : {
        opacity: 0,
      };

  return {
    containerRef,
    indicatorRef,
    setItemRef,
    hasIndicator: box !== null,
    indicatorStyle,
  };
}
