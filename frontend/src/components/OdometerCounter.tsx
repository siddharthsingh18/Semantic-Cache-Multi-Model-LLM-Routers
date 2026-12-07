import { type CSSProperties, type HTMLAttributes, useEffect, useMemo, useState } from "react";
import { useReducedMotion } from "../lib/useReducedMotion";
import styles from "./OdometerCounter.module.css";

export interface OdometerCounterProps extends Omit<HTMLAttributes<HTMLSpanElement>, "children"> {
  /** Formatted numeric text to display (e.g., "$4.70", "300", "87", "4 / 280"). */
  value: string;
}

const DIGIT_RE = /^[0-9]$/;

/**
 * Renders formatted numbers with vertical rolling 0-9 odometer reels on every
 * value change, keeping a single atomic text node for screen readers and DOM queries.
 */
export function OdometerCounter({ value, className, ...rest }: OdometerCounterProps) {
  const reducedMotion = useReducedMotion();
  const [mounted, setMounted] = useState(() => reducedMotion);

  useEffect(() => {
    if (reducedMotion) {
      setMounted(true);
      return;
    }
    if (mounted) return;
    if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
      setMounted(true);
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      setMounted(true);
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [mounted, reducedMotion]);

  const chars = useMemo(() => Array.from(value), [value]);

  return (
    <span
      className={className ? `${styles.counter} ${className}` : styles.counter}
      data-odometer="true"
      {...rest}
    >
      <span aria-hidden="true" className={styles.reels}>
        {chars.map((ch, idx) => {
          if (!DIGIT_RE.test(ch)) {
            return <span className={styles.symbol} data-symbol={ch} key={`sym-${String(idx)}`} />;
          }
          const digit = mounted ? Number(ch) : 0;
          return (
            <span
              className={styles.digitWindow}
              data-digit={ch}
              key={`pos-${String(chars.length - idx)}`}
              style={{ "--digit": String(digit) } as CSSProperties}
            >
              <span className={styles.digitTrack} />
            </span>
          );
        })}
      </span>
      <span className={styles.srValue}>{value}</span>
    </span>
  );
}
