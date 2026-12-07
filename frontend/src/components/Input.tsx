import {
  forwardRef,
  type InputHTMLAttributes,
  type TextareaHTMLAttributes,
  useEffect,
  useRef,
  useState,
} from "react";
import { useReducedMotion } from "../lib/useReducedMotion";
import styles from "./Input.module.css";
import { Spinner } from "./Spinner";

export type FieldPreviewState = "default" | "hover" | "pressed" | "focus";

interface SharedFieldProps {
  invalid?: boolean;
  shakeKey?: number;
  loading?: boolean;
  previewState?: FieldPreviewState;
  wrapperClassName?: string;
}

export type InputProps = InputHTMLAttributes<HTMLInputElement> & SharedFieldProps;
export type TextAreaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & SharedFieldProps;

function useInvalidShake(invalid: boolean, shakeKey?: number): boolean {
  const reducedMotion = useReducedMotion();
  const [shaking, setShaking] = useState(false);
  const prevInvalidRef = useRef(false);
  const prevKeyRef = useRef(shakeKey);

  useEffect(() => {
    const becameInvalid = invalid && !prevInvalidRef.current;
    const keyChanged = shakeKey !== undefined && shakeKey !== prevKeyRef.current && invalid;
    prevInvalidRef.current = invalid;
    prevKeyRef.current = shakeKey;

    if (reducedMotion || (!becameInvalid && !keyChanged)) {
      return;
    }

    setShaking(true);
    const timer = window.setTimeout(() => {
      setShaking(false);
    }, 320);
    return () => {
      window.clearTimeout(timer);
    };
  }, [invalid, reducedMotion, shakeKey]);

  return shaking;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    invalid = false,
    shakeKey,
    loading = false,
    disabled = false,
    previewState = "default",
    className,
    wrapperClassName,
    ...rest
  },
  ref,
) {
  const shaking = useInvalidShake(invalid, shakeKey);
  const isDisabled = disabled || loading;
  const stateClass = previewState !== "default" ? styles[`state-${previewState}`] : "";
  const controlClasses = [
    styles.control,
    styles.input,
    invalid ? styles.invalid : "",
    loading ? styles.withSpinner : "",
    shaking ? styles.shakeOnce : "",
    stateClass,
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClassName ? `${styles.wrap} ${wrapperClassName}` : styles.wrap}>
      <input
        aria-busy={loading ? "true" : undefined}
        aria-invalid={invalid ? "true" : undefined}
        className={controlClasses}
        data-invalid={invalid ? "true" : undefined}
        disabled={isDisabled}
        ref={ref}
        {...rest}
      />
      {loading && (
        <span aria-hidden="true" className={styles.spinnerSlot}>
          <Spinner decorative size="sm" />
        </span>
      )}
    </div>
  );
});

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  {
    invalid = false,
    shakeKey,
    loading = false,
    disabled = false,
    previewState = "default",
    className,
    wrapperClassName,
    ...rest
  },
  ref,
) {
  const shaking = useInvalidShake(invalid, shakeKey);
  const isDisabled = disabled || loading;
  const stateClass = previewState !== "default" ? styles[`state-${previewState}`] : "";
  const controlClasses = [
    styles.control,
    styles.textarea,
    invalid ? styles.invalid : "",
    loading ? styles.withSpinner : "",
    shaking ? styles.shakeOnce : "",
    stateClass,
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClassName ? `${styles.wrap} ${wrapperClassName}` : styles.wrap}>
      <textarea
        aria-busy={loading ? "true" : undefined}
        aria-invalid={invalid ? "true" : undefined}
        className={controlClasses}
        data-invalid={invalid ? "true" : undefined}
        disabled={isDisabled}
        ref={ref}
        {...rest}
      />
      {loading && (
        <span aria-hidden="true" className={styles.spinnerSlot}>
          <Spinner decorative size="sm" />
        </span>
      )}
    </div>
  );
});
