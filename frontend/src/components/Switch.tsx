import { useId } from "react";
import { Spinner } from "./Spinner";
import styles from "./Switch.module.css";

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  loading?: boolean;
  previewState?: "default" | "hover" | "pressed" | "focus";
  className?: string;
}

export function Switch({
  checked,
  onCheckedChange,
  label,
  disabled = false,
  loading = false,
  previewState = "default",
  className,
}: SwitchProps) {
  const labelId = useId();
  const isDisabled = disabled || loading;
  const stateClass = previewState !== "default" ? styles[`state-${previewState}`] : "";
  const buttonClasses = [styles.button, checked ? styles.checked : "", stateClass]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={className ? `${styles.wrapper} ${className}` : styles.wrapper}>
      <button
        aria-busy={loading ? "true" : undefined}
        aria-checked={checked}
        aria-labelledby={labelId}
        className={buttonClasses}
        disabled={isDisabled}
        onClick={() => {
          if (!isDisabled) {
            onCheckedChange(!checked);
          }
        }}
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
        onClick={() => {
          if (!isDisabled) {
            onCheckedChange(!checked);
          }
        }}
      >
        {label}
      </span>
      {loading && <Spinner decorative size="sm" />}
    </div>
  );
}
