import type { ReactNode } from "react";
import styles from "./Badge.module.css";

export type BadgeTone = "neutral" | "cache" | "small" | "large" | "success" | "warning" | "danger";

export interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}

export function Badge({ tone = "neutral", children, className }: BadgeProps) {
  const classes = [styles.badge, styles[tone], className ?? ""].filter(Boolean).join(" ");
  return <span className={classes}>{children}</span>;
}
