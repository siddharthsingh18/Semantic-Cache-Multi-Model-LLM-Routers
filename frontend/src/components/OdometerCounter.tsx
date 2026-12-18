import styles from "./OdometerCounter.module.css";

export interface OdometerCounterProps {
  /** Pre-formatted numeric text (e.g., "$14.20", "1,240", "72"). */
  value: string;
  className?: string;
}

/**
 * Renders formatted numbers in clean selectable tabular numerals with zero
 * decorative reel animations competing across metrics.
 */
export function OdometerCounter({ value, className }: OdometerCounterProps) {
  return (
    <span
      className={[styles.wrapper, className].filter(Boolean).join(" ")}
      data-odometer="static"
    >
      {value}
    </span>
  );
}
