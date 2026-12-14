import type { CSSProperties } from "react";
import { useReducedMotion } from "../lib/useMediaQuery";
import styles from "./OdometerCounter.module.css";

export interface OdometerCounterProps {
  /** Pre-formatted numeric text (e.g., "$14.20", "1,240", "72"). */
  value: string;
  className?: string;
}

/**
 * Renders formatted numbers with per-digit vertical rolling reels using CSS
 * transform only while exposing clean exact text for screen readers and DOM checks.
 */
export function OdometerCounter({ value, className }: OdometerCounterProps) {
  const reducedMotion = useReducedMotion();

  if (reducedMotion) {
    return (
      <span
        className={[styles.wrapper, className].filter(Boolean).join(" ")}
        data-odometer="static"
      >
        {value}
      </span>
    );
  }

  return (
    <span className={[styles.wrapper, className].filter(Boolean).join(" ")} data-odometer="rolling">
      <span className="srOnly">{value}</span>
      <span aria-hidden="true" className={styles.visual}>
        {Array.from(value).map((ch, idx) => {
          const digit = ch >= "0" && ch <= "9" ? Number(ch) : null;
          if (digit === null) {
            return (
              <span className={styles.staticChar} data-char={ch} key={`c-${String(idx)}-${ch}`} />
            );
          }
          const reelStyle = {
            "--digit": String(digit),
          } as CSSProperties;
          return (
            <span className={styles.digitSlot} key={`d-${String(idx)}`}>
              <span className={styles.reel} data-digit-value={digit} style={reelStyle} />
            </span>
          );
        })}
      </span>
    </span>
  );
}
