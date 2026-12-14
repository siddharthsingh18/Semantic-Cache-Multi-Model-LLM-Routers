import { forwardRef, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { triggerHaptic } from "../lib/haptics";
import type { ControlPreviewState } from "./Button";
import styles from "./Chip.module.css";

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  selected?: boolean;
  previewState?: ControlPreviewState;
  children: ReactNode;
}

export const Chip = forwardRef<HTMLButtonElement, ChipProps>(function Chip(
  {
    selected = false,
    previewState,
    disabled = false,
    type = "button",
    className,
    onClick,
    children,
    ...rest
  },
  ref,
) {
  const isDisabled = disabled || previewState === "disabled" || previewState === "loading";
  const classes = [
    styles.chip,
    selected ? styles.selected : "",
    previewState === "hover" ? styles.previewHover : "",
    previewState === "pressed" ? styles.previewPressed : "",
    previewState === "focus" ? styles.previewFocus : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (!isDisabled) {
      triggerHaptic(10);
    }
    onClick?.(event);
  };

  return (
    <button
      aria-busy={previewState === "loading" ? "true" : undefined}
      aria-pressed={selected}
      className={classes}
      data-preview-state={previewState}
      disabled={isDisabled}
      onClick={handleClick}
      ref={ref}
      type={type}
      {...rest}
    >
      {children}
    </button>
  );
});
