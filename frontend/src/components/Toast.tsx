import { type KeyboardEvent, useEffect } from "react";
import { Button } from "./Button";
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

export function Toast({
  open,
  title,
  description,
  tone = "info",
  action,
  onDismiss,
  durationMs = 5000,
}: ToastProps) {
  useEffect(() => {
    if (!open || durationMs <= 0) return;
    const timer = window.setTimeout(() => {
      onDismiss();
    }, durationMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [open, durationMs, onDismiss]);

  if (!open) return null;

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      onDismiss();
    }
  };

  return (
    <div
      aria-label={title}
      aria-live="polite"
      className={[styles.toast, styles[tone]].filter(Boolean).join(" ")}
      onKeyDown={handleKeyDown}
      role="status"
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
          ✕
        </button>
      </div>
    </div>
  );
}
