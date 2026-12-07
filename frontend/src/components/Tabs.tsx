import { type KeyboardEvent, type ReactNode, useId, useRef } from "react";
import { useGlidingIndicator } from "../lib/useGlidingIndicator";
import styles from "./Tabs.module.css";

export interface TabItem<T extends string = string> {
  id: T;
  label: string;
  disabled?: boolean;
  panel?: ReactNode;
}

export interface TabsProps<T extends string = string> {
  items: ReadonlyArray<TabItem<T>>;
  value: T;
  onChange: (nextId: T) => void;
  ariaLabel: string;
  className?: string;
}

export function Tabs<T extends string = string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
}: TabsProps<T>) {
  const baseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === value),
  );
  const { containerRef, indicatorRef, setItemRef, hasIndicator, indicatorStyle } =
    useGlidingIndicator(activeIndex);

  if (items.length === 0) {
    return null;
  }

  const activeItem = items.find((item) => item.id === value) ?? items[0];

  const moveFocus = (startIndex: number, step: number) => {
    const len = items.length;
    if (len === 0) return;

    for (let offset = 1; offset <= len; offset++) {
      const idx = (startIndex + step * offset + len * 2) % len;
      const candidate = items[idx];
      if (!candidate.disabled) {
        onChange(candidate.id);
        tabRefs.current[idx]?.focus();
        return;
      }
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      moveFocus(index, 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveFocus(index, -1);
    } else if (event.key === "Home") {
      event.preventDefault();
      const firstIdx = items.findIndex((i) => !i.disabled);
      if (firstIdx >= 0) {
        onChange(items[firstIdx].id);
        tabRefs.current[firstIdx]?.focus();
      }
    } else if (event.key === "End") {
      event.preventDefault();
      for (let i = items.length - 1; i >= 0; i--) {
        if (!items[i].disabled) {
          onChange(items[i].id);
          tabRefs.current[i]?.focus();
          break;
        }
      }
    }
  };

  return (
    <div className={className ? `${styles.root} ${className}` : styles.root}>
      <div
        aria-label={ariaLabel}
        className={styles.tablist}
        data-has-indicator={hasIndicator ? "true" : "false"}
        ref={containerRef}
        role="tablist"
      >
        <span
          aria-hidden="true"
          className={styles.tabIndicator}
          ref={indicatorRef}
          style={indicatorStyle}
        />
        {items.map((item, idx) => {
          const isSelected = item.id === activeItem.id;
          const tabId = `${baseId}-tab-${item.id}`;
          const panelId = `${baseId}-panel-${item.id}`;
          return (
            <button
              aria-controls={item.panel !== undefined ? panelId : undefined}
              aria-selected={isSelected}
              className={styles.tab}
              disabled={item.disabled}
              id={tabId}
              key={item.id}
              onClick={() => {
                if (!item.disabled) {
                  onChange(item.id);
                }
              }}
              onKeyDown={(e) => {
                handleKeyDown(e, idx);
              }}
              ref={(el) => {
                tabRefs.current[idx] = el;
                setItemRef(idx, el);
              }}
              role="tab"
              tabIndex={isSelected ? 0 : -1}
              type="button"
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {activeItem.panel !== undefined && (
        <div
          aria-labelledby={`${baseId}-tab-${activeItem.id}`}
          className={styles.panel}
          id={`${baseId}-panel-${activeItem.id}`}
          role="tabpanel"
          tabIndex={0}
        >
          {activeItem.panel}
        </div>
      )}
    </div>
  );
}
