import {
  forwardRef,
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { triggerHaptic } from "../lib/haptics";
import { useReducedMotion } from "../lib/useReducedMotion";
import styles from "./Button.module.css";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "ghost" | "icon";
export type ButtonPreviewState = "default" | "hover" | "pressed" | "focus";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  previewState?: ButtonPreviewState;
  magnetic?: boolean;
  haptic?: boolean;
  children: React.ReactNode;
}

const MAX_MAGNETIC_PX = 6;

function supportsDesktopMagnetic(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return (
    window.matchMedia("(hover: hover)").matches && window.matchMedia("(pointer: fine)").matches
  );
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "primary",
    loading = false,
    disabled = false,
    previewState = "default",
    magnetic = true,
    haptic = true,
    type = "button",
    className,
    onClick,
    onPointerMove,
    onPointerLeave,
    onPointerCancel,
    children,
    ...rest
  },
  forwardedRef,
) {
  const reducedMotion = useReducedMotion();
  const localRef = useRef<HTMLButtonElement | null>(null);
  const isDisabled = disabled || loading;

  const setRefs = useCallback(
    (node: HTMLButtonElement | null) => {
      localRef.current = node;
      if (typeof forwardedRef === "function") {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    },
    [forwardedRef],
  );

  const resetMagnet = useCallback(() => {
    const el = localRef.current;
    if (!el) return;
    el.style.setProperty("--mag-x", "0px");
    el.style.setProperty("--mag-y", "0px");
  }, []);

  useEffect(() => {
    if (isDisabled || reducedMotion || !magnetic) {
      resetMagnet();
    }
  }, [isDisabled, magnetic, reducedMotion, resetMagnet]);

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    onPointerMove?.(e);
    if (
      isDisabled ||
      reducedMotion ||
      !magnetic ||
      previewState !== "default" ||
      e.pointerType === "touch" ||
      !supportsDesktopMagnetic()
    ) {
      return;
    }
    const el = localRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    let px = (e.clientX - (rect.left + rect.width * 0.5)) * 0.22;
    let py = (e.clientY - (rect.top + rect.height * 0.5)) * 0.22;
    const dist = Math.hypot(px, py);
    if (dist > MAX_MAGNETIC_PX) {
      const ratio = MAX_MAGNETIC_PX / dist;
      px *= ratio;
      py *= ratio;
    }
    el.style.setProperty("--mag-x", `${px.toFixed(2)}px`);
    el.style.setProperty("--mag-y", `${py.toFixed(2)}px`);
  };

  const handlePointerLeave = (e: PointerEvent<HTMLButtonElement>) => {
    resetMagnet();
    onPointerLeave?.(e);
  };

  const handlePointerCancel = (e: PointerEvent<HTMLButtonElement>) => {
    resetMagnet();
    onPointerCancel?.(e);
  };

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (!isDisabled && haptic) {
      triggerHaptic(10);
    }
    onClick?.(e);
  };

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
      onClick={handleClick}
      onPointerCancel={handlePointerCancel}
      onPointerLeave={handlePointerLeave}
      onPointerMove={handlePointerMove}
      ref={setRefs}
      type={type}
      {...rest}
    >
      {loading && <Spinner decorative size="sm" />}
      {!(loading && variant === "icon") && children}
    </button>
  );
});
