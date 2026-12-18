import { type CSSProperties, useId } from "react";
import styles from "./Slider.module.css";

export interface SliderProps {
  id?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  label: string;
  descriptionId?: string;
  onChange?: (next: number) => void;
  className?: string;
}

/**
 * Accessible range slider with transform-only GPU track fill and spring-settled
 * thumb (< 8% overshoot).
 */
export function Slider({
  id: providedId,
  value,
  min = 0,
  max = 1,
  step = 0.01,
  disabled = false,
  label,
  descriptionId,
  onChange,
  className,
}: SliderProps) {
  const generatedId = useId();
  const id = providedId ?? generatedId;
  const frac = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;

  return (
    <div
      className={[styles.wrap, disabled ? styles.disabled : "", className ?? ""]
        .filter(Boolean)
        .join(" ")}
      style={{ "--slider-frac": frac.toFixed(4) } as CSSProperties}
    >
      <div aria-hidden="true" className={styles.track}>
        <div className={styles.fill} />
        <div className={styles.thumbRail}>
          <div className={styles.thumb} />
        </div>
      </div>
      <input
        aria-describedby={descriptionId}
        aria-label={label}
        className={styles.native}
        disabled={disabled}
        id={id}
        max={max}
        min={min}
        onChange={(e) => {
          onChange?.(Number(e.target.value));
        }}
        step={step}
        type="range"
        value={value}
      />
    </div>
  );
}
