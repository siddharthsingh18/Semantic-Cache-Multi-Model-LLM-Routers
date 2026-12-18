import {
  type ButtonHTMLAttributes,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useState,
} from "react";
import { triggerHaptic } from "../lib/haptics";
import styles from "./Button.module.css";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "ghost" | "icon";
export type ControlPreviewState =
  "default" | "hover" | "pressed" | "focus" | "disabled" | "loading";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  success?: boolean;
  previewState?: ControlPreviewState;
  children: ReactNode;
}

export function Button({
  variant = "primary",
  loading = false,
  success = false,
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
}: ButtonProps) {
  const isBusy = loading || previewState === "loading";
  const isDisabled = disabled || isBusy || previewState === "disabled";
  const [pressed, setPressed] = useState(false);

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (!isDisabled) {
      triggerHaptic(10);
      void import("../lib/soundFx").then((m) => m.playUiSound("tap", true));
    }
    onClick?.(event);
  };

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (!isDisabled) setPressed(true);
    onPointerDown?.(event);
  };

  const clearPressed = () => {
    if (pressed) setPressed(false);
  };

  const classes = [
    styles.button,
    styles[variant],
    previewState === "hover" ? styles.previewHover : "",
    previewState === "pressed" || pressed ? styles.previewPressed : "",
    previewState === "focus" ? styles.previewFocus : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      aria-busy={isBusy ? "true" : undefined}
      className={classes}
      data-pressed={pressed && !isDisabled ? "true" : undefined}
      data-preview-state={previewState}
      data-success={success ? "true" : undefined}
      disabled={isDisabled}
      onBlur={() => {
        clearPressed();
      }}
      onClick={handleClick}
      onPointerCancel={(e) => {
        clearPressed();
        onPointerCancel?.(e);
      }}
      onPointerDown={handlePointerDown}
      onPointerLeave={(e) => {
        clearPressed();
        onPointerLeave?.(e);
      }}
      onPointerUp={(e) => {
        clearPressed();
        onPointerUp?.(e);
      }}
      type={type}
      {...rest}
    >
      {isBusy && <Spinner decorative size="sm" />}
      {!isBusy && success && (
        <svg
          aria-hidden="true"
          className={styles.successCheck}
          fill="none"
          height="16"
          viewBox="0 0 18 18"
          width="16"
        >
          <path
            d="M4 9.5L7.4 12.9L14.2 5.6"
            pathLength={100}
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
          />
        </svg>
      )}
      <span className={styles.inner}>{children}</span>
    </button>
  );
}
