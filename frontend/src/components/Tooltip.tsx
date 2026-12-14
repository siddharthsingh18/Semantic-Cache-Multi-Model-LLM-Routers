import { type KeyboardEvent, type ReactNode, useId, useState } from "react";
import styles from "./Tooltip.module.css";

export interface TooltipProps {
  content: ReactNode;
  children: ReactNode;
  className?: string;
}

export function Tooltip({ content, children, className }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();

  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <span
      className={[styles.wrap, className ?? ""].filter(Boolean).join(" ")}
      onBlur={() => {
        setOpen(false);
      }}
      onFocus={() => {
        setOpen(true);
      }}
      onKeyDown={handleKeyDown}
      onMouseEnter={() => {
        setOpen(true);
      }}
      onMouseLeave={() => {
        setOpen(false);
      }}
    >
      <span aria-describedby={open ? tooltipId : undefined}>{children}</span>
      {open && (
        <span className={styles.bubble} id={tooltipId} role="tooltip">
          {content}
        </span>
      )}
    </span>
  );
}
