import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { triggerHaptic } from "../lib/haptics";
import { useReducedMotion } from "../lib/useReducedMotion";
import { Button } from "./Button";
import styles from "./Toast.module.css";

export type ToastTone = "info" | "success" | "warning" | "danger";

export interface ToastAction {
  label: string;
  onClick: () => void;
  loading?: boolean;
}

export interface ToastProps {
  open?: boolean;
  tone?: ToastTone;
  title: string;
  description?: string;
  action?: ToastAction;
  onDismiss?: () => void;
  autoHideMs?: number;
  className?: string;
}

const SWIPE_DISMISS_THRESHOLD_PX = 72;

export function Toast({
  open = true,
  tone = "info",
  title,
  description,
  action,
  onDismiss,
  autoHideMs,
  className,
}: ToastProps) {
  const reducedMotion = useReducedMotion();
  const [swipeX, setSwipeX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [dismissingDir, setDismissingDir] = useState<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const swipeXRef = useRef(0);
  const draggingRef = useRef(false);
  const pointerIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      swipeXRef.current = 0;
      draggingRef.current = false;
      setSwipeX(0);
      setDragging(false);
      setDismissingDir(null);
      startXRef.current = null;
      return;
    }
    if (!autoHideMs || !onDismiss) {
      return;
    }
    const timer = window.setTimeout(onDismiss, autoHideMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [open, autoHideMs, onDismiss]);

  if (!open) {
    return null;
  }

  const isAssertive = tone === "danger" || tone === "warning";
  const classes = [
    styles.toast,
    styles[tone],
    dragging ? styles.dragging : "",
    dismissingDir !== null ? styles.dismissing : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && onDismiss) {
      event.stopPropagation();
      onDismiss();
    }
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!onDismiss) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a")) return;
    startXRef.current = event.clientX;
    swipeXRef.current = 0;
    draggingRef.current = true;
    pointerIdRef.current = typeof event.pointerId === "number" ? event.pointerId : null;
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore capture failure in synthetic test environments.
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || startXRef.current === null) return;
    if (pointerIdRef.current !== null && event.pointerId !== pointerIdRef.current) {
      return;
    }
    const delta = event.clientX - startXRef.current;
    swipeXRef.current = delta;
    setSwipeX(delta);
  };

  const finishSwipe = (cancelled = false) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    startXRef.current = null;
    pointerIdRef.current = null;
    const finalDelta = swipeXRef.current;
    swipeXRef.current = 0;
    if (!cancelled && onDismiss && Math.abs(finalDelta) >= SWIPE_DISMISS_THRESHOLD_PX) {
      triggerHaptic(10);
      if (reducedMotion) {
        setSwipeX(0);
        onDismiss();
        return;
      }
      const dir = finalDelta >= 0 ? 1 : -1;
      setDismissingDir(dir);
      setSwipeX(dir * 180);
      window.setTimeout(() => {
        onDismiss();
      }, 150);
      return;
    }
    setSwipeX(0);
  };

  const swipeStyle: CSSProperties = {
    "--swipe-x": `${String(swipeX)}px`,
    "--swipe-opacity": String(Math.max(0.15, 1 - Math.abs(swipeX) / 200)),
  } as CSSProperties;

  return (
    <div
      aria-live={isAssertive ? "assertive" : "polite"}
      className={classes}
      data-swipeable={onDismiss ? "true" : "false"}
      onKeyDown={handleKeyDown}
      onPointerCancel={() => {
        finishSwipe(true);
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={() => {
        finishSwipe(false);
      }}
      role={isAssertive ? "alert" : "status"}
      style={swipeStyle}
    >
      <div className={styles.content}>
        <strong className={styles.title}>{title}</strong>
        {description && <p className={styles.description}>{description}</p>}
      </div>
      <div className={styles.actions}>
        {action && (
          <Button loading={action.loading} onClick={action.onClick} variant="ghost">
            {action.label}
          </Button>
        )}
        {onDismiss && (
          <button
            aria-label={`Dismiss ${title}`}
            className={styles.dismiss}
            onClick={() => {
              triggerHaptic(10);
              onDismiss();
            }}
            type="button"
          >
            ✕
          </button>
        )}
      </div>
    </div>
  );
}
