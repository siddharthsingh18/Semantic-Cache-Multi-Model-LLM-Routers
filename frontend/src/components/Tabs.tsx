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
  ariaLabel: string;
  items: TabItem<T>[];
  value: T;
  onChange: (nextValue: T) => void;
  className?: string;
  externalPanelId?: string;
}

export function Tabs<T extends string = string>({
  ariaLabel,
  items,
  value,
  onChange,
  className,
  externalPanelId,
}: TabsProps<T>) {
  const baseId = useId();
  const listRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIdx = Math.max(
    0,
    items.findIndex((item) => item.id === value),
  );
  const activeItem = items[activeIdx];
  const indicator = useGlidingIndicator(tabRefs, listRef, activeIdx, [items.length]);

  const moveFocus = (fromIndex: number, step: number) => {
    const count = items.length;
    for (let offset = 1; offset <= count; offset += 1) {
      const idx = (fromIndex + step * offset + count * 4) % count;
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
      const first = items.findIndex((i) => !i.disabled);
      if (first >= 0) {
        onChange(items[first].id);
        tabRefs.current[first]?.focus();
      }
    } else if (event.key === "End") {
      event.preventDefault();
      for (let idx = items.length - 1; idx >= 0; idx -= 1) {
        if (!items[idx].disabled) {
          onChange(items[idx].id);
          tabRefs.current[idx]?.focus();
          break;
        }
      }
    }
  };

  const containerClass = [styles.tabs, className ?? ""].filter(Boolean).join(" ");

  return (
    <div className={containerClass}>
      <div aria-label={ariaLabel} className={styles.tablist} ref={listRef} role="tablist">
        <span
          aria-hidden="true"
          className={styles.indicator}
          data-active-index={String(activeIdx)}
          data-testid="tabs-gliding-indicator"
          style={indicator.style}
        />
        {items.map((item, idx) => {
          const isSelected = item.id === activeItem?.id;
          const tabId = `${baseId}-tab-${item.id}`;
          const panelId = `${baseId}-panel-${item.id}`;
          const controlsId =
            item.panel !== undefined
              ? panelId
              : externalPanelId && isSelected
                ? externalPanelId
                : undefined;
          return (
            <button
              aria-controls={controlsId}
              aria-selected={isSelected}
              className={[styles.tab, isSelected ? styles.tabActive : ""].filter(Boolean).join(" ")}
              disabled={item.disabled}
              id={tabId}
              key={item.id}
              onClick={() => {
                if (!item.disabled) onChange(item.id);
              }}
              onKeyDown={(e) => {
                handleKeyDown(e, idx);
              }}
              ref={(el) => {
                tabRefs.current[idx] = el;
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

      {activeItem && activeItem.panel !== undefined && (
        <div
          aria-labelledby={`${baseId}-tab-${activeItem.id}`}
          className={styles.panel}
          id={`${baseId}-panel-${activeItem.id}`}
          role="tabpanel"
        >
          {activeItem.panel}
        </div>
      )}
    </div>
  );
}
