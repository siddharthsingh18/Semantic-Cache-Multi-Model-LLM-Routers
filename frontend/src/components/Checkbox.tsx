import { useId } from "react";
import { triggerHaptic } from "../lib/haptics";
import styles from "./Checkbox.module.css";

export interface CheckboxProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Accessible custom checkbox with a stroke-dashoffset drawn tick and 44 px tap target.
 */
export function Checkbox({
  checked,
  onCheckedChange,
  label,
  disabled = false,
  className,
}: CheckboxProps) {
  const id = useId();
  return (
    <label
      className={[styles.root, disabled ? styles.disabled : "", className ?? ""]
        .filter(Boolean)
        .join(" ")}
      htmlFor={id}
    >
      <input
        checked={checked}
        className={styles.input}
        disabled={disabled}
        id={id}
        onChange={(e) => {
          triggerHaptic(10);
          onCheckedChange(e.target.checked);
        }}
        type="checkbox"
      />
      <span
        aria-hidden="true"
        className={[styles.box, checked ? styles.boxChecked : ""].filter(Boolean).join(" ")}
      >
        <svg className={styles.svg} fill="none" viewBox="0 0 16 16">
          <path
            className={styles.tick}
            d="M3.5 8.4L6.6 11.5L12.6 4.8"
            pathLength={100}
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
          />
        </svg>
      </span>
      <span className={styles.label}>{label}</span>
    </label>
  );
}
