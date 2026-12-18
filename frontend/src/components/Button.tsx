import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from "react";
import { triggerHaptic } from "../lib/haptics";
import styles from "./Button.module.css";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "ghost" | "icon";
export type ControlPreviewState =
  "default" | "hover" | "pressed" | "focus" | "disabled" | "loading";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  previewState?: ControlPreviewState;
  children: ReactNode;
}

export function Button({
  variant = "primary",
  loading = false,
  previewState,
  disabled = false,
  type = "button",
  className,
  onClick,
  children,
  ...rest
}: ButtonProps) {
  const isBusy = loading || previewState === "loading";
  const isDisabled = disabled || isBusy || previewState === "disabled";

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (!isDisabled) {
      triggerHaptic(10);
    }
    onClick?.(event);
  };

  const classes = [
    styles.button,
    styles[variant],
    previewState === "hover" ? styles.previewHover : "",
    previewState === "pressed" ? styles.previewPressed : "",
    previewState === "focus" ? styles.previewFocus : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      aria-busy={isBusy ? "true" : undefined}
      className={classes}
      data-preview-state={previewState}
      disabled={isDisabled}
      onClick={handleClick}
      type={type}
      {...rest}
    >
      {isBusy && <Spinner decorative size="sm" />}
      <span className={styles.inner}>{children}</span>
    </button>
  );
}
