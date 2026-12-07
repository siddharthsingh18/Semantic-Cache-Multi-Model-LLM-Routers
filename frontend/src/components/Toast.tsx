import { type KeyboardEvent, useEffect } from "react";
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
  useEffect(() => {
    if (!open || !autoHideMs || !onDismiss) {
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
  const classes = [styles.toast, styles[tone], className ?? ""].filter(Boolean).join(" ");

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && onDismiss) {
      event.stopPropagation();
      onDismiss();
    }
  };

  return (
    <div
      aria-live={isAssertive ? "assertive" : "polite"}
      className={classes}
      onKeyDown={handleKeyDown}
      role={isAssertive ? "alert" : "status"}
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
            onClick={onDismiss}
            type="button"
          >
            ✕
          </button>
        )}
      </div>
    </div>
  );
}
