import type { ReactNode } from "react";
import styles from "./Badge.module.css";

export type BadgeTone = "neutral" | "cache" | "small" | "large" | "warning" | "danger";

export interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}

function SemanticIcon({ tone }: { tone: BadgeTone }) {
  if (tone === "cache") {
    return (
      <svg aria-hidden="true" fill="none" height="12" viewBox="0 0 12 12" width="12">
        <path
          d="M2.2 6.2L4.8 8.8L9.8 3.4"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.6"
        />
      </svg>
    );
  }
  if (tone === "warning") {
    return (
      <svg aria-hidden="true" fill="none" height="12" viewBox="0 0 12 12" width="12">
        <path
          d="M6 1.5L10.2 3.2V6C10.2 8.4 8.3 9.9 6 10.7C3.7 9.9 1.8 8.4 1.8 6V3.2L6 1.5Z"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="1.4"
        />
      </svg>
    );
  }
  if (tone === "danger") {
    return (
      <svg aria-hidden="true" fill="none" height="12" viewBox="0 0 12 12" width="12">
        <circle cx="6" cy="6" r="4.8" stroke="currentColor" strokeWidth="1.4" />
        <path
          d="M4.2 4.2L7.8 7.8M7.8 4.2L4.2 7.8"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.4"
        />
      </svg>
    );
  }
  return null;
}

export function Badge({ tone = "neutral", children, className }: BadgeProps) {
  const classes = [styles.badge, styles[tone], className ?? ""].filter(Boolean).join(" ");
  return (
    <span className={classes}>
      <SemanticIcon tone={tone} />
      <span>{children}</span>
    </span>
  );
}
