import { useId } from "react";
import { triggerHaptic } from "../lib/haptics";
import type { ControlPreviewState } from "./Button";
import styles from "./Switch.module.css";

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  previewState?: ControlPreviewState;
  className?: string;
}

export function Switch({
  checked,
  onCheckedChange,
  label,
  disabled = false,
  previewState,
  className,
}: SwitchProps) {
  const labelId = useId();
  const isBusy = previewState === "loading";
  const isDisabled = disabled || isBusy || previewState === "disabled";
  const btnClasses = [
    styles.button,
    checked ? styles.checked : "",
    previewState === "hover" ? styles.previewHover : "",
    previewState === "pressed" ? styles.previewPressed : "",
    previewState === "focus" ? styles.previewFocus : "",
    isBusy ? styles.previewLoading : "",
  ]
    .filter(Boolean)
    .join(" ");

  const handleToggle = () => {
    if (isDisabled) return;
    triggerHaptic(10);
    onCheckedChange(!checked);
  };

  return (
    <div className={[styles.row, className ?? ""].filter(Boolean).join(" ")}>
      <button
        aria-busy={isBusy ? "true" : undefined}
        aria-checked={checked}
        aria-labelledby={labelId}
        className={btnClasses}
        data-preview-state={previewState}
        disabled={isDisabled}
        onClick={handleToggle}
        role="switch"
        type="button"
      >
        <span aria-hidden="true" className={styles.track}>
          <span className={styles.thumb} />
        </span>
      </button>
      <span className={styles.label} id={labelId} onClick={handleToggle}>
        {label}
      </span>
    </div>
  );
}
