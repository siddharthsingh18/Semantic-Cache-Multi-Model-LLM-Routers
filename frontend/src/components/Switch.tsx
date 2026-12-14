import { useId } from "react";
import styles from "./Switch.module.css";

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}

export function Switch({
  checked,
  onCheckedChange,
  label,
  disabled = false,
  className,
}: SwitchProps) {
  const labelId = useId();
  const btnClasses = [styles.button, checked ? styles.checked : ""].filter(Boolean).join(" ");

  return (
    <div className={[styles.row, className ?? ""].filter(Boolean).join(" ")}>
      <button
        aria-checked={checked}
        aria-labelledby={labelId}
        className={btnClasses}
        disabled={disabled}
        onClick={() => {
          if (!disabled) onCheckedChange(!checked);
        }}
        role="switch"
        type="button"
      >
        <span aria-hidden="true" className={styles.track}>
          <span className={styles.thumb} />
        </span>
      </button>
      <span
        className={styles.label}
        id={labelId}
        onClick={() => {
          if (!disabled) onCheckedChange(!checked);
        }}
      >
        {label}
      </span>
    </div>
  );
}
