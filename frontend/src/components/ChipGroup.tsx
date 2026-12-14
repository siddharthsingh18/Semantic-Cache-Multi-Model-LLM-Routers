import { useRef } from "react";
import { useGlidingIndicator } from "../lib/useGlidingIndicator";
import { Chip } from "./Chip";
import styles from "./ChipGroup.module.css";

export interface ChipGroupOption<T extends string = string> {
  value: T;
  label: string;
  count?: number;
  disabled?: boolean;
}

export interface ChipGroupProps<T extends string = string> {
  ariaLabel: string;
  options: ReadonlyArray<ChipGroupOption<T>>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

/**
 * Filter / option chip strip with an underlying transform-only sliding pill
 * indicator behind the active option.
 */
export function ChipGroup<T extends string = string>({
  ariaLabel,
  options,
  value,
  onChange,
  className,
}: ChipGroupProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLElement | null>>([]);
  const activeIndex = options.findIndex((o) => o.value === value);
  const labelsKey = options.map((o) => `${o.value}:${o.label}:${String(o.count ?? "")}`).join("|");
  const gliding = useGlidingIndicator(itemRefs, containerRef, activeIndex, [labelsKey]);

  return (
    <div
      aria-label={ariaLabel}
      className={[styles.group, className].filter(Boolean).join(" ")}
      ref={containerRef}
      role="group"
    >
      <span
        aria-hidden="true"
        className={styles.indicator}
        data-testid="chip-sliding-pill"
        style={gliding.style}
      />
      {options.map((opt, idx) => {
        const active = opt.value === value;
        return (
          <Chip
            className={[styles.item, active ? styles.selectedOverlay : ""]
              .filter(Boolean)
              .join(" ")}
            disabled={opt.disabled}
            key={opt.value}
            onClick={() => {
              onChange(opt.value);
            }}
            ref={(el) => {
              itemRefs.current[idx] = el;
            }}
            selected={active}
          >
            {typeof opt.count === "number" ? `${opt.label} (${String(opt.count)})` : opt.label}
          </Chip>
        );
      })}
    </div>
  );
}
