import { type KeyboardEvent, type ReactNode, useId, useState } from "react";
import styles from "./Tooltip.module.css";

export interface TooltipProps {
  content: string;
  children: ReactNode;
  className?: string;
}

export function Tooltip({ content, children, className }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <span
      className={className ? `${styles.root} ${className}` : styles.root}
      onMouseEnter={() => {
        setOpen(true);
      }}
      onMouseLeave={() => {
        setOpen(false);
      }}
    >
      <button
        aria-describedby={open ? tooltipId : undefined}
        className={styles.trigger}
        onBlur={() => {
          setOpen(false);
        }}
        onFocus={() => {
          setOpen(true);
        }}
        onKeyDown={handleKeyDown}
        type="button"
      >
        {children}
      </button>
      {open && (
        <span className={styles.bubble} id={tooltipId} role="tooltip">
          {content}
        </span>
      )}
    </span>
  );
}
