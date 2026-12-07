import { forwardRef, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { triggerHaptic } from "../lib/haptics";
import styles from "./Chip.module.css";
import { Spinner } from "./Spinner";

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  selected?: boolean;
  loading?: boolean;
  inGroup?: boolean;
  haptic?: boolean;
  previewState?: "default" | "hover" | "pressed" | "focus";
  children: ReactNode;
}

export const Chip = forwardRef<HTMLButtonElement, ChipProps>(function Chip(
  {
    selected = false,
    loading = false,
    disabled = false,
    inGroup = false,
    haptic = true,
    previewState = "default",
    className,
    onClick,
    children,
    ...rest
  },
  ref,
) {
  const isDisabled = disabled || loading;
  const stateClass = previewState !== "default" ? styles[`state-${previewState}`] : "";
  const classes = [
    styles.chip,
    selected ? styles.selected : "",
    inGroup ? styles.inGroup : "",
    stateClass,
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (!isDisabled && haptic) {
      triggerHaptic(10);
    }
    onClick?.(e);
  };

  return (
    <button
      aria-busy={loading ? "true" : undefined}
      aria-pressed={selected}
      className={classes}
      disabled={isDisabled}
      onClick={handleClick}
      ref={ref}
      type="button"
      {...rest}
    >
      {loading && <Spinner decorative size="sm" />}
      {children}
    </button>
  );
});
