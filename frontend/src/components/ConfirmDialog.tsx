import { useId, useRef } from "react";
import { useFocusTrap } from "../lib/useFocusTrap";
import { Button } from "./Button";
import styles from "./ConfirmDialog.module.css";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  pending?: boolean;
  restoreFocusEl?: HTMLElement | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  pending = false,
  restoreFocusEl = null,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descId = useId();

  useFocusTrap({
    active: open,
    containerRef: dialogRef,
    onEscape: onCancel,
    restoreFocusEl,
  });

  if (!open) return null;

  return (
    <div
      className={styles.backdrop}
      data-testid="confirm-dialog-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget && !pending) {
          onCancel();
        }
      }}
    >
      <div
        aria-describedby={descId}
        aria-labelledby={titleId}
        aria-modal="true"
        className={styles.dialog}
        data-testid="confirm-dialog"
        ref={dialogRef}
        role="alertdialog"
        tabIndex={-1}
      >
        <h2 className={styles.title} id={titleId}>
          {title}
        </h2>
        <p className={styles.body} id={descId}>
          {description}
        </p>
        <div className={styles.actions}>
          <Button disabled={pending} onClick={onCancel} variant="ghost">
            {cancelLabel}
          </Button>
          <Button loading={pending} onClick={onConfirm} variant="primary">
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
