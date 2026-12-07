import { type KeyboardEvent, useId, useRef } from "react";
import { useFocusTrap } from "../lib/useFocusTrap";
import { Button } from "./Button";
import styles from "./ConfirmDialog.module.css";
import { GlassCard } from "./GlassCard";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  loading = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useFocusTrap(dialogRef, open, {
    initialFocusRef: cancelRef,
    onClose: () => {
      if (!loading) {
        onCancel();
      }
    },
    restoreFocus: true,
  });

  if (!open) {
    return null;
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && !loading) {
      event.stopPropagation();
      onCancel();
    }
  };

  return (
    <div
      className={styles.backdrop}
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) {
          onCancel();
        }
      }}
    >
      <GlassCard
        aria-describedby={descId}
        aria-labelledby={titleId}
        aria-modal="true"
        className={styles.dialog}
        elementRef={(el) => {
          dialogRef.current = el;
        }}
        onKeyDown={handleKeyDown}
        role="alertdialog"
        tabIndex={-1}
        tint="violet"
      >
        <h2 className={styles.title} id={titleId}>
          {title}
        </h2>
        <p className={styles.description} id={descId}>
          {description}
        </p>
        <div className={styles.actions}>
          <Button disabled={loading} onClick={onCancel} ref={cancelRef} variant="ghost">
            {cancelLabel}
          </Button>
          <Button loading={loading} onClick={onConfirm} variant="primary">
            {confirmLabel}
          </Button>
        </div>
      </GlassCard>
    </div>
  );
}
