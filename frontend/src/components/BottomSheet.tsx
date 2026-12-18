import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { animate, useMotionValue } from "motion/react";
import { triggerHaptic } from "../lib/haptics";
import { DEFAULT_SPRING_PRESETS } from "../lib/motionLanguage";
import { useFocusTrap } from "../lib/useFocusTrap";
import { useMediaQuery, useReducedMotion } from "../lib/useMediaQuery";
import { computeFlipTransform } from "../lib/viewTransitions";
import type { GlassCardTint } from "./GlassCard";
import styles from "./BottomSheet.module.css";

export type SheetSnapPoint = "full" | "half" | "peek";

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  restoreFocusEl: HTMLElement | null;
  ariaLabelledBy: string;
  tint?: GlassCardTint;
  desktopVariant?: "drawer" | "modal";
  initialSnap?: SheetSnapPoint;
  sourceRect?: DOMRect | null;
  transitionMode?: "view-transition" | "transform" | "instant";
  testId?: string;
  backdropTestId?: string;
  children: ReactNode;
}

const SPRING_CONFIG = {
  type: "spring" as const,
  stiffness: DEFAULT_SPRING_PRESETS.smooth.stiffness,
  damping: DEFAULT_SPRING_PRESETS.smooth.damping,
  mass: DEFAULT_SPRING_PRESETS.smooth.mass,
};

function getSnapOffsets(vh: number): Record<SheetSnapPoint, number> {
  const safeH = Math.max(360, vh);
  return {
    full: 0,
    half: Math.round(safeH * 0.36),
    peek: Math.round(safeH * 0.64),
  };
}

function rubberBandNegative(delta: number): number {
  return -Math.pow(Math.abs(delta), 0.72) * 1.45;
}

/**
 * Responsive detail sheet: renders a draggable 3-snap spring bottom sheet on
 * mobile viewports and a desktop drawer/dialog above 900 px.
 */
export function BottomSheet({
  open,
  onClose,
  restoreFocusEl,
  ariaLabelledBy,
  tint = "violet",
  desktopVariant = "drawer",
  initialSnap = "half",
  sourceRect = null,
  transitionMode = "transform",
  testId = "bottom-sheet",
  backdropTestId = "bottom-sheet-backdrop",
  children,
}: BottomSheetProps) {
  const isDesktop = useMediaQuery("(min-width: 900px)");
  const reducedMotion = useReducedMotion();
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const [snap, setSnap] = useState<SheetSnapPoint>(initialSnap);
  const [dragging, setDragging] = useState(false);
  const y = useMotionValue(0);
  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    baseOffset: number;
    lastY: number;
    lastTs: number;
    velocityY: number;
  } | null>(null);

  useFocusTrap({
    active: open,
    containerRef: sheetRef,
    onEscape: onClose,
    restoreFocusEl,
  });

  const snapTo = useCallback(
    (targetSnap: SheetSnapPoint, velocity = 0) => {
      const vh = typeof window !== "undefined" ? window.innerHeight : 844;
      const targetOffset = getSnapOffsets(vh)[targetSnap];
      setSnap(targetSnap);
      if (reducedMotion) {
        y.set(targetOffset);
        return;
      }
      animate(y, targetOffset, { ...SPRING_CONFIG, velocity });
    },
    [reducedMotion, y],
  );

  useEffect(() => {
    if (!open) return;
    if (isDesktop) {
      y.set(0);
      return;
    }
    const vh = typeof window !== "undefined" ? window.innerHeight : 844;
    const offsets = getSnapOffsets(vh);
    const startOffset = offsets[initialSnap];
    setSnap(initialSnap);
    if (reducedMotion) {
      y.set(startOffset);
      return;
    }
    y.set(vh * 0.9);
    const ctrl = animate(y, startOffset, SPRING_CONFIG);
    return () => {
      ctrl.stop();
    };
  }, [open, isDesktop, initialSnap, reducedMotion, y]);

  useEffect(() => {
    if (!open || isDesktop) return;
    const el = sheetRef.current;
    if (!el) return;
    const unsubscribe = y.on("change", (latest) => {
      el.style.transform = `translate3d(0, ${latest.toFixed(1)}px, 0)`;
    });
    el.style.transform = `translate3d(0, ${y.get().toFixed(1)}px, 0)`;
    return () => {
      unsubscribe();
      el.style.transform = "";
    };
  }, [open, isDesktop, y]);

  useLayoutEffect(() => {
    const el = sheetRef.current;
    if (!open || !isDesktop || !el || reducedMotion || transitionMode !== "transform") return;
    if (typeof el.animate !== "function") return;
    const initialTransform = computeFlipTransform(sourceRect, el);
    const anim = el.animate(
      [
        { transform: initialTransform, opacity: 0.35 },
        { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1 },
      ],
      { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
    return () => {
      anim.cancel();
    };
  }, [open, isDesktop, reducedMotion, sourceRect, transitionMode]);

  if (!open) return null;

  const beginDrag = (event: PointerEvent<HTMLElement>, fromBody = false) => {
    if (isDesktop || event.button > 0) return;
    if (fromBody && bodyRef.current && bodyRef.current.scrollTop > 2) return;
    setDragging(true);
    const startOffset = y.get();
    dragStateRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      baseOffset: startOffset,
      lastY: event.clientY,
      lastTs: performance.now(),
      velocityY: 0,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in unit tests
    }
  };

  const moveDrag = (event: PointerEvent<HTMLElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const now = performance.now();
    const dt = Math.max(4, now - drag.lastTs);
    drag.velocityY = ((event.clientY - drag.lastY) / dt) * 1000;
    drag.lastY = event.clientY;
    drag.lastTs = now;

    const rawY = drag.baseOffset + (event.clientY - drag.startY);
    if (rawY < 0) {
      y.set(rubberBandNegative(rawY));
    } else {
      y.set(rawY);
    }
  };

  const endDrag = (event: PointerEvent<HTMLElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragStateRef.current = null;
    setDragging(false);

    const currentY = y.get();
    const vel = drag.velocityY;
    const vh = typeof window !== "undefined" ? window.innerHeight : 844;
    const offsets = getSnapOffsets(vh);

    if (vel > 650 || currentY > offsets.peek + 64) {
      triggerHaptic(10);
      if (reducedMotion) {
        onClose();
        return;
      }
      const dismissAnim = animate(y, vh, { ...SPRING_CONFIG, velocity: vel });
      void dismissAnim.then(
        () => {
          onClose();
        },
        () => {
          onClose();
        },
      );
      return;
    }

    if (vel < -550) {
      triggerHaptic(10);
      snapTo(snap === "peek" ? "half" : "full", vel);
      return;
    }

    const candidates: Array<{ key: SheetSnapPoint; dist: number }> = [
      { key: "full", dist: Math.abs(currentY - offsets.full) },
      { key: "half", dist: Math.abs(currentY - offsets.half) },
      { key: "peek", dist: Math.abs(currentY - offsets.peek) },
    ];
    candidates.sort((a, b) => a.dist - b.dist);
    triggerHaptic(10);
    snapTo(candidates[0].key, vel);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowUp") {
      event.preventDefault();
      snapTo(snap === "peek" ? "half" : "full");
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      if (snap === "full") snapTo("half");
      else if (snap === "half") snapTo("peek");
      else onClose();
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      snapTo(snap === "peek" ? "half" : snap === "half" ? "full" : "peek");
    }
  };

  const backdropClasses = [
    styles.backdrop,
    isDesktop
      ? desktopVariant === "modal"
        ? styles.desktopBackdropCenter
        : styles.desktopBackdropRight
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  const sheetClasses = [
    styles.sheet,
    styles[`tint-${tint}`],
    isDesktop ? (desktopVariant === "modal" ? styles.desktopModal : styles.desktopDrawer) : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={backdropClasses}
      data-testid={backdropTestId}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        aria-labelledby={ariaLabelledBy}
        aria-modal="true"
        className={sheetClasses}
        data-dragging={dragging ? "true" : undefined}
        data-snap={isDesktop ? "desktop" : snap}
        data-testid={testId}
        data-tint={tint}
        data-transition-mode={reducedMotion ? "instant" : transitionMode}
        ref={sheetRef}
        role="dialog"
        tabIndex={-1}
      >
        {!isDesktop && (
          <button
            aria-label={`Resize detail sheet (currently ${snap}; drag or press Up/Down arrows)`}
            className={styles.handleBar}
            data-testid="sheet-drag-handle"
            onKeyDown={handleKeyDown}
            onPointerCancel={endDrag}
            onPointerDown={(e) => {
              beginDrag(e, false);
            }}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            type="button"
          >
            <span aria-hidden="true" className={styles.handlePill} />
            <span className={styles.snapHint}>{snap}</span>
          </button>
        )}

        <div
          className={styles.body}
          onPointerCancel={endDrag}
          onPointerDown={(e) => {
            beginDrag(e, true);
          }}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          ref={bodyRef}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
