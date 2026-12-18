import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { triggerHaptic } from "../lib/haptics";
import { DEFAULT_SPRING_PRESETS } from "../lib/motionLanguage";
import { useReducedMotion } from "../lib/useMediaQuery";
import { Button } from "./Button";
import { PrismIcon } from "./PrismIcon";
import styles from "./Toast.module.css";

export type ToastTone = "info" | "success" | "warning" | "error";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastProps {
  open: boolean;
  title: string;
  description?: string;
  tone?: ToastTone;
  action?: ToastAction;
  onDismiss: () => void;
  durationMs?: number;
}

const SWIPE_DISMISS_PX = 64;
const RUBBER_ANCHOR_PX = 100;
const VELOCITY_FLING_PX_MS = 0.45;

function applyRubberBand(dx: number): number {
  const abs = Math.abs(dx);
  if (abs <= RUBBER_ANCHOR_PX) return dx;
  return Math.sign(dx) * (RUBBER_ANCHOR_PX + Math.sqrt((abs - RUBBER_ANCHOR_PX) * 16));
}

export function Toast({
  open,
  title,
  description,
  tone = "info",
  action,
  onDismiss,
  durationMs = 5000,
}: ToastProps) {
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startXRef = useRef<number | null>(null);
  const lastXRef = useRef<number>(0);
  const lastTsRef = useRef<number>(0);
  const velocityRef = useRef<number>(0);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    setDragX(0);
    setDragging(false);
    startXRef.current = null;
    velocityRef.current = 0;
  }, [open, title]);

  useEffect(() => {
    if (!open || durationMs <= 0 || dragging) return;
    const timer = window.setTimeout(() => {
      onDismiss();
    }, durationMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [open, durationMs, dragging, onDismiss]);

  if (!open) return null;

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      onDismiss();
    }
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    if (!Number.isFinite(event.clientX)) return;
    startXRef.current = event.clientX;
    lastXRef.current = event.clientX;
    lastTsRef.current = event.timeStamp || performance.now();
    velocityRef.current = 0;
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in unit tests might not support capture
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (startXRef.current === null || !Number.isFinite(event.clientX)) return;
    const nowTs = event.timeStamp || performance.now();
    const dt = Math.max(1, nowTs - lastTsRef.current);
    velocityRef.current = (event.clientX - lastXRef.current) / dt;
    lastXRef.current = event.clientX;
    lastTsRef.current = nowTs;
    setDragX(applyRubberBand(event.clientX - startXRef.current));
  };

  const handlePointerEnd = (event?: PointerEvent<HTMLDivElement>) => {
    if (startXRef.current === null) return;
    const rawDx = event && Number.isFinite(event.clientX) ? event.clientX - startXRef.current : dragX;
    const vx = velocityRef.current;
    startXRef.current = null;
    setDragging(false);

    const flung =
      Math.abs(vx) >= VELOCITY_FLING_PX_MS && Math.sign(vx) === Math.sign(rawDx || vx);
    if (Math.abs(rawDx) >= SWIPE_DISMISS_PX || flung) {
      triggerHaptic(10);
      setDragX(0);
      onDismiss();
    } else if (!reducedMotion && Math.abs(dragX) > 2) {
      const start = dragX;
      void import("motion/react").then(({ animate }) => {
        animate(start, 0, {
          type: "spring",
          stiffness: DEFAULT_SPRING_PRESETS.smooth.stiffness,
          damping: DEFAULT_SPRING_PRESETS.smooth.damping,
          mass: DEFAULT_SPRING_PRESETS.smooth.mass,
          onUpdate: (v) => {
            setDragX(v);
          },
        });
      });
    } else {
      setDragX(0);
    }
  };

  const dragStyle: CSSProperties = {
    "--toast-drag-x": `${String(dragX)}px`,
    opacity: dragX !== 0 ? Math.max(0.25, 1 - Math.abs(dragX) / 140) : undefined,
  } as CSSProperties;

  return (
    <div
      aria-label={title}
      aria-live="polite"
      className={[styles.toast, styles[tone], dragging ? styles.dragging : ""]
        .filter(Boolean)
        .join(" ")}
      data-testid="toast-notification"
      onKeyDown={handleKeyDown}
      onPointerCancel={handlePointerEnd}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      role="status"
      style={dragStyle}
    >
      <div className={styles.body}>
        <strong className={styles.title}>{title}</strong>
        {description && <span className={styles.desc}>{description}</span>}
      </div>
      <div className={styles.actions}>
        {action && (
          <Button onClick={action.onClick} variant="ghost">
            {action.label}
          </Button>
        )}
        <Button
          aria-label="Dismiss notification"
          className={styles.dismiss}
          onClick={onDismiss}
          variant="icon"
        >
          <PrismIcon name="close" size={14} />
        </Button>
      </div>
    </div>
  );
}
