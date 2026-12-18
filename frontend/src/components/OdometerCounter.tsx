import { useEffect, useRef, useState } from "react";
import styles from "./OdometerCounter.module.css";

export interface OdometerCounterProps {
  /** Pre-formatted numeric text (e.g., "$14.20", "1,240", "72"). */
  value: string;
  className?: string;
}

/**
 * Renders formatted numbers in tabular numerals without layout shift,
 * subtly settling only digits that changed since the previous frame.
 */
export function OdometerCounter({ value, className }: OdometerCounterProps) {
  const prevRef = useRef(value);
  const [changeEpoch, setChangeEpoch] = useState(0);
  const changedIndicesRef = useRef<Set<number>>(new Set());

  if (prevRef.current !== value) {
    const prevChars = prevRef.current.split("");
    const nextChars = value.split("");
    const nextSet = new Set<number>();
    const offset = nextChars.length - prevChars.length;
    for (let i = 0; i < nextChars.length; i += 1) {
      const ch = nextChars[i];
      const pi = i - offset;
      const pch = pi >= 0 ? prevChars[pi] : "";
      if (ch !== pch && /\d/.test(ch)) {
        nextSet.add(i);
      }
    }
    changedIndicesRef.current = nextSet;
    prevRef.current = value;
  }

  useEffect(() => {
    if (changedIndicesRef.current.size > 0) {
      setChangeEpoch((e) => e + 1);
    }
  }, [value]);

  const chars = value.split("");
  const changed = changedIndicesRef.current;

  return (
    <span
      aria-label={value}
      className={[styles.wrapper, className].filter(Boolean).join(" ")}
      data-odometer="static"
    >
      {chars.map((ch, idx) => {
        const isDigit = /\d/.test(ch);
        const didChange = changed.has(idx);
        return (
          <span
            aria-hidden="true"
            className={[
              isDigit ? styles.digit : styles.punct,
              didChange ? styles.changed : "",
            ]
              .filter(Boolean)
              .join(" ")}
            key={didChange ? `${String(idx)}-${String(changeEpoch)}` : String(idx)}
          >
            {ch}
          </span>
        );
      })}
    </span>
  );
}
