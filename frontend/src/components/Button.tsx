import type { ButtonHTMLAttributes, ReactNode } from "react";
import styles from "./Button.module.css";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "ghost" | "icon";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  children: ReactNode;
}

export function Button({
  variant = "primary",
  loading = false,
  disabled = false,
  type = "button",
  className,
  children,
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || loading;
  const classes = [styles.button, styles[variant], className ?? ""].filter(Boolean).join(" ");

  return (
    <button
      aria-busy={loading ? "true" : undefined}
      className={classes}
      disabled={isDisabled}
      type={type}
      {...rest}
    >
      {loading && <Spinner decorative size="sm" />}
      <span>{children}</span>
    </button>
  );
}
