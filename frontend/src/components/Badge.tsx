import type { ReactNode } from "react";
import styles from "./Badge.module.css";
import { type SemanticKind, SemanticShape } from "./SemanticShape";

export type BadgeTone = "neutral" | "cache" | "small" | "large" | "warning" | "danger";

export interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}

const TONE_SHAPE: Record<Exclude<BadgeTone, "neutral">, SemanticKind> = {
  cache: "cache",
  small: "small",
  large: "large",
  warning: "guard",
  danger: "danger",
};

export function Badge({ tone = "neutral", children, className }: BadgeProps) {
  const classes = [styles.badge, styles[tone], className ?? ""].filter(Boolean).join(" ");
  return (
    <span className={classes}>
      {tone !== "neutral" && <SemanticShape kind={TONE_SHAPE[tone]} size={12} />}
      <span>{children}</span>
    </span>
  );
}
