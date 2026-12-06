import type { ButtonHTMLAttributes, ReactNode } from "react";
import styles from "./Chip.module.css";
import { Spinner } from "./Spinner";

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  selected?: boolean;
  loading?: boolean;
  previewState?: "default" | "hover" | "pressed" | "focus";
  children: ReactNode;
}

export function Chip({
  selected = false,
  loading = false,
  disabled = false,
  previewState = "default",
  className,
  children,
  ...rest
}: ChipProps) {
  const isDisabled = disabled || loading;
  const stateClass = previewState !== "default" ? styles[`state-${previewState}`] : "";
  const classes = [styles.chip, selected ? styles.selected : "", stateClass, className ?? ""]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      aria-busy={loading ? "true" : undefined}
      aria-pressed={selected}
      className={classes}
      disabled={isDisabled}
      type="button"
      {...rest}
    >
      {loading && <Spinner decorative size="sm" />}
      {children}
    </button>
  );
}
