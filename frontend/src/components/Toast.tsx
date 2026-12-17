import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { triggerHaptic } from "../lib/haptics";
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

  useEffect(() => {
    setDragX(0);
    setDragging(false);
    startXRef.current = null;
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
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in unit tests might not support capture
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (startXRef.current === null || !Number.isFinite(event.clientX)) return;
    setDragX(event.clientX - startXRef.current);
  };

  const handlePointerEnd = (event?: PointerEvent<HTMLDivElement>) => {
    if (startXRef.current === null) return;
    const dx = event && Number.isFinite(event.clientX) ? event.clientX - startXRef.current : dragX;
    startXRef.current = null;
    setDragging(false);
    if (Math.abs(dx) >= SWIPE_DISMISS_PX) {
      triggerHaptic(10);
      setDragX(0);
      onDismiss();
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
        <button
          aria-label={`Dismiss ${title}`}
          className={styles.dismiss}
          onClick={onDismiss}
          type="button"
        >
          <PrismIcon interactive name="close" size={16} />
        </button>
      </div>
    </div>
  );
}
