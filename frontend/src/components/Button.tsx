import type { ButtonHTMLAttributes, ReactNode } from "react";
import styles from "./Button.module.css";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "ghost" | "icon";
export type ButtonPreviewState = "default" | "hover" | "pressed" | "focus";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  previewState?: ButtonPreviewState;
  children: ReactNode;
}

export function Button({
  variant = "primary",
  loading = false,
  disabled = false,
  previewState = "default",
  type = "button",
  className,
  children,
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || loading;
  const stateClass = previewState !== "default" ? styles[`state-${previewState}`] : "";
  const classes = [
    styles.button,
    styles[variant],
    loading ? styles.loading : "",
    stateClass,
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      aria-busy={loading ? "true" : undefined}
      className={classes}
      disabled={isDisabled}
      type={type}
      {...rest}
    >
      {loading && <Spinner decorative size="sm" />}
      {!(loading && variant === "icon") && children}
    </button>
  );
}
