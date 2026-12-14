import type { ButtonHTMLAttributes, ReactNode } from "react";
import styles from "./Chip.module.css";

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  selected?: boolean;
  children: ReactNode;
}

export function Chip({
  selected = false,
  type = "button",
  className,
  children,
  ...rest
}: ChipProps) {
  const classes = [styles.chip, selected ? styles.selected : "", className ?? ""]
    .filter(Boolean)
    .join(" ");

  return (
    <button aria-pressed={selected} className={classes} type={type} {...rest}>
      {children}
    </button>
  );
}
