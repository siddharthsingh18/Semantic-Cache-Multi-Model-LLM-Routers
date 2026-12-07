import {
  type CSSProperties,
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

function canUseFinePointerEffects(reducedMotion: boolean): boolean {
  if (reducedMotion || typeof window === "undefined") return false;
  if (typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

/**
 * Gently pulls primary CTA controls toward fine cursor hover (clamped <= 6px),
 * strictly skipping motion when prefers-reduced-motion or coarse touch is active.
 */
export function useMagneticMotion(reducedMotion: boolean, maxOffsetPx = 6) {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const rafRef = useRef(0);

  useEffect(() => {
    return () => {
      window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (!canUseFinePointerEffects(reducedMotion)) return;
      const el = event.currentTarget;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1;
      const nextX = Math.max(-maxOffsetPx, Math.min(maxOffsetPx, nx * maxOffsetPx));
      const nextY = Math.max(-maxOffsetPx, Math.min(maxOffsetPx, ny * maxOffsetPx));

      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = window.requestAnimationFrame(() => {
        setOffset({ x: Number(nextX.toFixed(2)), y: Number(nextY.toFixed(2)) });
      });
    },
    [maxOffsetPx, reducedMotion],
  );

  const onPointerLeave = useCallback(() => {
    window.cancelAnimationFrame(rafRef.current);
    setOffset({ x: 0, y: 0 });
  }, []);

  const style: CSSProperties | undefined = canUseFinePointerEffects(reducedMotion)
    ? { transform: `translate3d(${String(offset.x)}px, ${String(offset.y)}px, 0)` }
    : undefined;

  return { style, onPointerMove, onPointerLeave };
}

/**
 * Subtle composited 3D perspective tilt on glass feature cards (clamped <= 5deg),
 * skipping transform updates under reduced-motion or coarse touch devices.
 */
export function useCardTilt(reducedMotion: boolean, maxDeg = 5) {
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });
  const rafRef = useRef(0);

  useEffect(() => {
    return () => {
      window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (!canUseFinePointerEffects(reducedMotion)) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1;
      const rx = Math.max(-maxDeg, Math.min(maxDeg, -ny * maxDeg));
      const ry = Math.max(-maxDeg, Math.min(maxDeg, nx * maxDeg));

      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = window.requestAnimationFrame(() => {
        setTilt({ rx: Number(rx.toFixed(2)), ry: Number(ry.toFixed(2)) });
      });
    },
    [maxDeg, reducedMotion],
  );

  const onPointerLeave = useCallback(() => {
    window.cancelAnimationFrame(rafRef.current);
    setTilt({ rx: 0, ry: 0 });
  }, []);

  const active = !reducedMotion && (tilt.rx !== 0 || tilt.ry !== 0);
  const style: CSSProperties | undefined = canUseFinePointerEffects(reducedMotion)
    ? {
        transform: active
          ? `perspective(920px) rotateX(${String(tilt.rx)}deg) rotateY(${String(tilt.ry)}deg) translate3d(0, -2px, 0)`
          : "perspective(920px) rotateX(0deg) rotateY(0deg) translate3d(0, 0, 0)",
      }
    : undefined;

  return { style, onPointerMove, onPointerLeave };
}
