import { useId } from "react";
import { triggerHaptic } from "../lib/haptics";
import { Spinner } from "./Spinner";
import styles from "./Switch.module.css";

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  loading?: boolean;
  haptic?: boolean;
  previewState?: "default" | "hover" | "pressed" | "focus";
  className?: string;
}

export function Switch({
  checked,
  onCheckedChange,
  label,
  disabled = false,
  loading = false,
  haptic = true,
  previewState = "default",
  className,
}: SwitchProps) {
  const labelId = useId();
  const isDisabled = disabled || loading;
  const stateClass = previewState !== "default" ? styles[`state-${previewState}`] : "";
  const buttonClasses = [styles.button, checked ? styles.checked : "", stateClass]
    .filter(Boolean)
    .join(" ");

  const toggle = () => {
    if (isDisabled) return;
    if (haptic) {
      triggerHaptic(10);
    }
    onCheckedChange(!checked);
  };

  return (
    <div className={className ? `${styles.wrapper} ${className}` : styles.wrapper}>
      <button
        aria-busy={loading ? "true" : undefined}
        aria-checked={checked}
        aria-labelledby={labelId}
        className={buttonClasses}
        disabled={isDisabled}
        onClick={toggle}
        role="switch"
        type="button"
      >
        <span className={styles.track}>
          <span className={styles.thumb} />
        </span>
      </button>
      <span
        className={isDisabled ? `${styles.label} ${styles.labelDisabled}` : styles.label}
        id={labelId}
        onClick={toggle}
      >
        {label}
      </span>
      {loading && <Spinner decorative size="sm" />}
    </div>
  );
}
