import {
  forwardRef,
  type ButtonHTMLAttributes,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useState,
} from "react";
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
    onPointerDown,
    onPointerUp,
    onPointerCancel,
    onPointerLeave,
    children,
    ...rest
  },
  ref,
) {
  const isDisabled = disabled || previewState === "disabled" || previewState === "loading";
  const [pressed, setPressed] = useState(false);

  const classes = [
    styles.chip,
    selected ? styles.selected : "",
    previewState === "hover" ? styles.previewHover : "",
    previewState === "pressed" || pressed ? styles.previewPressed : "",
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
      data-pressed={pressed && !isDisabled ? "true" : undefined}
      data-preview-state={previewState}
      disabled={isDisabled}
      onBlur={() => {
        if (pressed) setPressed(false);
      }}
      onClick={handleClick}
      onPointerCancel={(e) => {
        setPressed(false);
        onPointerCancel?.(e);
      }}
      onPointerDown={(e: PointerEvent<HTMLButtonElement>) => {
        if (!isDisabled) setPressed(true);
        onPointerDown?.(e);
      }}
      onPointerLeave={(e) => {
        setPressed(false);
        onPointerLeave?.(e);
      }}
      onPointerUp={(e) => {
        setPressed(false);
        onPointerUp?.(e);
      }}
      ref={ref}
      type={type}
      {...rest}
    >
      {children}
    </button>
  );
});
