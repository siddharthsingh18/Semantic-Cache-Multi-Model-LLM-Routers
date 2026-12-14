import type { ButtonHTMLAttributes, MouseEvent, PointerEvent, ReactNode } from "react";
import { triggerHaptic } from "../lib/haptics";
import { useReducedMotion } from "../lib/useMediaQuery";
import styles from "./Button.module.css";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "ghost" | "icon";
export type ControlPreviewState =
  "default" | "hover" | "pressed" | "focus" | "disabled" | "loading";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  magnetic?: boolean;
  previewState?: ControlPreviewState;
  children: ReactNode;
}

const MAX_MAGNETIC_PX = 6;

export function Button({
  variant = "primary",
  loading = false,
  magnetic = true,
  previewState,
  disabled = false,
  type = "button",
  className,
  onPointerMove,
  onPointerLeave,
  onClick,
  children,
  ...rest
}: ButtonProps) {
  const reducedMotion = useReducedMotion();
  const isBusy = loading || previewState === "loading";
  const isDisabled = disabled || isBusy || previewState === "disabled";

  const canPull =
    magnetic &&
    !isDisabled &&
    !reducedMotion &&
    !previewState &&
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(hover: hover) and (pointer: fine)").matches);

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (
      canPull &&
      event.pointerType !== "touch" &&
      Number.isFinite(event.clientX) &&
      Number.isFinite(event.clientY)
    ) {
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nx = (event.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
        const ny = (event.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
        const px = Math.max(-MAX_MAGNETIC_PX, Math.min(MAX_MAGNETIC_PX, nx * MAX_MAGNETIC_PX));
        const py = Math.max(-MAX_MAGNETIC_PX, Math.min(MAX_MAGNETIC_PX, ny * MAX_MAGNETIC_PX));
        event.currentTarget.style.setProperty("--mag-x", `${px.toFixed(2)}px`);
        event.currentTarget.style.setProperty("--mag-y", `${py.toFixed(2)}px`);
      }
    }
    onPointerMove?.(event);
  };

  const handlePointerLeave = (event: PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.style.setProperty("--mag-x", "0px");
    event.currentTarget.style.setProperty("--mag-y", "0px");
    onPointerLeave?.(event);
  };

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
      onPointerLeave={handlePointerLeave}
      onPointerMove={handlePointerMove}
      type={type}
      {...rest}
    >
      {isBusy && <Spinner decorative size="sm" />}
      <span className={styles.inner}>{children}</span>
    </button>
  );
}
