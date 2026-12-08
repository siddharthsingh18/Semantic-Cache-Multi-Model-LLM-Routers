import { animate, useMotionValue } from "motion/react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { setAnimationActive, setPageBusySource } from "../lib/frameBudget";
import { triggerHaptic } from "../lib/haptics";
import { useFocusTrap } from "../lib/useFocusTrap";
import { useReducedMotion } from "../lib/useReducedMotion";
import styles from "./BottomSheet.module.css";
import {
  applyRubberBand,
  computeSnapOffsets,
  resolveSheetFlingTarget,
  SHEET_SNAP_ORDER,
  type SheetSnapPoint,
} from "./bottomSheetPhysics";

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  ariaLabelledBy: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  tint?: "violet" | "teal" | "indigo" | "amber";
  initialSnap?: SheetSnapPoint;
  cardStyle?: CSSProperties;
  dataTestId?: string;
  children: ReactNode;
}

const SNAP_LABELS: Record<SheetSnapPoint, string> = {
  peek: "Peek height (34%)",
  half: "Half height (58%)",
  full: "Full height (92%)",
};

export function BottomSheet({
  open,
  onClose,
  ariaLabelledBy,
  initialFocusRef,
  tint,
  initialSnap = "half",
  cardStyle,
  dataTestId = "bottom-sheet",
  children,
}: BottomSheetProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();

  const [snap, setSnap] = useState<SheetSnapPoint>(initialSnap);
  const y = useMotionValue(0);

  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startClientY: number;
    startY: number;
    lastClientY: number;
    lastTs: number;
    velocityY: number;
  }>({
    active: false,
    pointerId: -1,
    startClientY: 0,
    startY: 0,
    lastClientY: 0,
    lastTs: 0,
    velocityY: 0,
  });

  useEffect(() => {
    const applyTransform = (nextY: number) => {
      if (sheetRef.current) {
        sheetRef.current.style.transform = `translate3d(0, ${String(nextY)}px, 0)`;
      }
    };
    applyTransform(y.get());
    return y.on("change", applyTransform);
  }, [y, open]);

  useFocusTrap(sheetRef, open, {
    initialFocusRef,
    onClose,
    restoreFocus: false,
  });

  const getViewportHeight = useCallback(
    () => (typeof window !== "undefined" ? window.innerHeight || 844 : 844),
    [],
  );

  const setSheetWillChange = useCallback((active: boolean) => {
    if (sheetRef.current) {
      sheetRef.current.style.willChange = active ? "transform" : "auto";
    }
  }, []);

  const animateToSnap = useCallback(
    (targetSnap: SheetSnapPoint, flingVelocity = 0) => {
      const offsets = computeSnapOffsets(getViewportHeight());
      const targetY = offsets[targetSnap];
      setSnap(targetSnap);

      if (reducedMotion) {
        setSheetWillChange(false);
        y.set(targetY);
        return;
      }

      setSheetWillChange(true);
      void animate(y, targetY, {
        type: "spring",
        stiffness: 380,
        damping: 34,
        mass: 0.9,
        velocity: flingVelocity,
      }).then(() => {
        setSheetWillChange(false);
      });
    },
    [getViewportHeight, reducedMotion, setSheetWillChange, y],
  );

  const dismissWithSpring = useCallback(
    (flingVelocity = 0) => {
      const offsets = computeSnapOffsets(getViewportHeight());
      if (reducedMotion) {
        setSheetWillChange(false);
        onClose();
        return;
      }

      setSheetWillChange(true);
      const controls = animate(y, offsets.close, {
        type: "spring",
        stiffness: 420,
        damping: 36,
        velocity: flingVelocity,
      });
      void controls.then(() => {
        setSheetWillChange(false);
        onClose();
      });
    },
    [getViewportHeight, onClose, reducedMotion, setSheetWillChange, y],
  );

  useEffect(() => {
    setAnimationActive("bottom-sheet", open);
    if (!open) {
      setPageBusySource("bottom-sheet-drag", false);
      return;
    }
    const offsets = computeSnapOffsets(getViewportHeight());
    setSnap(initialSnap);

    if (reducedMotion) {
      setSheetWillChange(false);
      y.set(offsets[initialSnap]);
      return () => {
        setAnimationActive("bottom-sheet", false);
        setPageBusySource("bottom-sheet-drag", false);
      };
    }

    setSheetWillChange(true);
    y.set(offsets.close);
    void animate(y, offsets[initialSnap], {
      type: "spring",
      stiffness: 360,
      damping: 32,
      mass: 0.9,
    }).then(() => {
      setSheetWillChange(false);
    });
    return () => {
      setAnimationActive("bottom-sheet", false);
      setPageBusySource("bottom-sheet-drag", false);
    };
  }, [getViewportHeight, initialSnap, open, reducedMotion, setSheetWillChange, y]);

  const windowCleanupRef = useRef<(() => void) | null>(null);

  useEffect(
    () => () => {
      windowCleanupRef.current?.();
      windowCleanupRef.current = null;
    },
    [],
  );

  // Prevent background page scroll chaining while sheet is open
  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  if (!open) {
    return null;
  }

  const moveDrag = (clientY: number) => {
    const d = dragRef.current;
    if (!d.active) return;

    const now = performance.now();
    const dt = Math.max(0.004, (now - d.lastTs) / 1000);
    const instantVelocity = (clientY - d.lastClientY) / dt;
    d.velocityY = d.velocityY * 0.4 + instantVelocity * 0.6;
    d.lastClientY = clientY;
    d.lastTs = now;

    const offsets = computeSnapOffsets(getViewportHeight());
    const rawY = d.startY + (clientY - d.startClientY);

    if (rawY < offsets.full) {
      // Rubber-band upward past Full edge
      y.set(offsets.full + applyRubberBand(rawY - offsets.full, 240, 0.45));
    } else if (rawY > offsets.peek) {
      // Soft rubber-band resistance below Peek before close threshold
      const excess = rawY - offsets.peek;
      y.set(offsets.peek + excess * 0.72);
    } else {
      y.set(rawY);
    }
  };

  const endDrag = () => {
    const d = dragRef.current;
    if (!d.active) return;
    d.active = false;
    setPageBusySource("bottom-sheet-drag", false);
    windowCleanupRef.current?.();
    windowCleanupRef.current = null;

    const offsets = computeSnapOffsets(getViewportHeight());
    const nextTarget = resolveSheetFlingTarget({
      currentY: y.get(),
      velocityY: d.velocityY,
      offsets,
      currentSnap: snap,
    });

    triggerHaptic(10);
    if (nextTarget === "close") {
      dismissWithSpring(d.velocityY);
    } else {
      animateToSnap(nextTarget, d.velocityY);
    }
  };

  const attachWindowDrag = () => {
    windowCleanupRef.current?.();
    if (typeof window === "undefined") return;
    const onWinMove = (ev: globalThis.PointerEvent) => {
      if (dragRef.current.active && dragRef.current.pointerId === ev.pointerId) {
        moveDrag(ev.clientY);
      }
    };
    const onWinUp = (ev: globalThis.PointerEvent) => {
      const pid = (ev as { pointerId?: number }).pointerId;
      if (pid === undefined || dragRef.current.pointerId === pid) {
        endDrag();
      }
    };
    window.addEventListener("pointermove", onWinMove);
    window.addEventListener("pointerup", onWinUp);
    window.addEventListener("pointercancel", onWinUp);
    windowCleanupRef.current = () => {
      window.removeEventListener("pointermove", onWinMove);
      window.removeEventListener("pointerup", onWinUp);
      window.removeEventListener("pointercancel", onWinUp);
    };
  };

  const startDrag = (clientY: number, pointerId: number) => {
    const now = performance.now();
    setSheetWillChange(true);
    setPageBusySource("bottom-sheet-drag", true);
    dragRef.current = {
      active: true,
      pointerId,
      startClientY: clientY,
      startY: y.get(),
      lastClientY: clientY,
      lastTs: now,
      velocityY: 0,
    };
    attachWindowDrag();
  };

  const handleHandlePointerDown = (event: PointerEvent<HTMLElement>) => {
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* synthetic / unsupported pointer environments */
    }
    startDrag(event.clientY, event.pointerId);
  };

  const handleBodyPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    // Only initiate sheet drag from body when scrolled cleanly to top
    if ((bodyRef.current?.scrollTop ?? 0) > 2) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, textarea, summary")) return;
    dragRef.current = {
      active: false,
      pointerId: event.pointerId,
      startClientY: event.clientY,
      startY: y.get(),
      lastClientY: event.clientY,
      lastTs: performance.now(),
      velocityY: 0,
    };
  };

  const handleBodyPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (d.pointerId !== event.pointerId) return;
    if (!d.active) {
      const deltaY = event.clientY - d.startClientY;
      // Only hijack scroll into sheet drag if pulling downward at top OR already in peek/half
      if ((bodyRef.current?.scrollTop ?? 0) <= 1 && deltaY > 8) {
        d.active = true;
        d.startClientY = event.clientY;
        d.startY = y.get();
      } else {
        return;
      }
    }
    moveDrag(event.clientY);
  };

  const handleHandleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const idx = SHEET_SNAP_ORDER.indexOf(snap);
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const next = SHEET_SNAP_ORDER[Math.min(SHEET_SNAP_ORDER.length - 1, idx + 1)];
      animateToSnap(next);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      if (idx <= 0) {
        dismissWithSpring();
      } else {
        animateToSnap(SHEET_SNAP_ORDER[idx - 1]);
      }
    } else if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  };

  const handleSheetKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  };

  const snapIndex = SHEET_SNAP_ORDER.indexOf(snap);

  const tree = (
    <div
      className={styles.backdrop}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          dismissWithSpring();
        }
      }}
    >
      <div
        aria-labelledby={ariaLabelledBy}
        aria-modal="true"
        className={styles.sheet}
        data-snap={snap}
        data-testid={dataTestId}
        data-tint={tint}
        onKeyDown={handleSheetKeyDown}
        ref={sheetRef}
        role="dialog"
        style={cardStyle}
        tabIndex={-1}
      >
        <div
          className={styles.handleZone}
          data-testid="sheet-drag-zone"
          onPointerDown={handleHandlePointerDown}
        >
          <button
            aria-label="Resize detail sheet"
            aria-valuemax={2}
            aria-valuemin={0}
            aria-valuenow={snapIndex}
            aria-valuetext={SNAP_LABELS[snap]}
            className={styles.handleButton}
            data-testid="sheet-drag-handle"
            onKeyDown={handleHandleKeyDown}
            role="slider"
            type="button"
          >
            <span aria-hidden="true" className={styles.handleBar} />
          </button>
        </div>

        <div
          className={styles.body}
          onPointerCancel={endDrag}
          onPointerDown={handleBodyPointerDown}
          onPointerMove={handleBodyPointerMove}
          onPointerUp={endDrag}
          ref={bodyRef}
        >
          {children}
        </div>
      </div>
    </div>
  );

  return createPortal(tree, document.body);
}
