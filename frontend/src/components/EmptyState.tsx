import type { ReactNode } from "react";
import { BrandMark } from "./BrandMark";
import styles from "./EmptyState.module.css";
import { GlassCard } from "./GlassCard";

export interface EmptyStateProps {
  title: string;
  description: string;
  icon?: string;
  action?: ReactNode;
  headingLevel?: "h2" | "h3";
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  headingLevel = "h2",
  className,
}: EmptyStateProps) {
  const Heading = headingLevel;

  return (
    <GlassCard className={[styles.box, className ?? ""].filter(Boolean).join(" ")}>
      <span aria-hidden="true" className={styles.icon}>
        {icon ?? <BrandMark animate={false} size={28} />}
      </span>
      <Heading className={styles.title}>{title}</Heading>
      <p className={styles.description}>{description}</p>
      {action && <div className={styles.action}>{action}</div>}
    </GlassCard>
  );
}
