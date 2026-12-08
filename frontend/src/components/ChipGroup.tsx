import { type ReactNode } from "react";
import { useGlidingIndicator } from "../lib/useGlidingIndicator";
import { Chip } from "./Chip";
import styles from "./ChipGroup.module.css";

export interface ChipGroupItem<T extends string = string> {
  id: T;
  label: ReactNode;
  disabled?: boolean;
  loading?: boolean;
}

export interface ChipGroupProps<T extends string = string> {
  items: ReadonlyArray<ChipGroupItem<T>>;
  value: T | null;
  onChange: (nextId: T) => void;
  ariaLabel?: string;
  className?: string;
  bare?: boolean;
}

/**
 * Group of mutually selectable filter/option Chips with an animated sliding selection pill.
 */
export function ChipGroup<T extends string = string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
  bare = false,
}: ChipGroupProps<T>) {
  const activeIndex = value !== null ? items.findIndex((item) => item.id === value) : -1;
  const { containerRef, indicatorRef, setItemRef, hasIndicator, indicatorStyle } =
    useGlidingIndicator(activeIndex);

  const rootClassName = [styles.group, bare ? styles.groupBare : "", className ?? ""]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      aria-label={ariaLabel}
      className={rootClassName}
      data-has-indicator={hasIndicator ? "true" : "false"}
      ref={containerRef}
      role={ariaLabel ? "group" : undefined}
    >
      <span
        aria-hidden="true"
        className={styles.selectionPill}
        ref={indicatorRef}
        style={indicatorStyle}
      />
      {items.map((item, idx) => {
        const isSelected = value === item.id;
        return (
          <Chip
            disabled={item.disabled}
            inGroup={hasIndicator}
            key={item.id}
            loading={item.loading}
            onClick={() => {
              onChange(item.id);
            }}
            ref={(el) => {
              setItemRef(idx, el);
            }}
            selected={isSelected}
          >
            {item.label}
          </Chip>
        );
      })}
    </div>
  );
}
