import type { ReactNode } from "react";
import { BrandIllustration, type BrandIllustrationVariant } from "./BrandIllustrations";
import { BrandMark } from "./BrandMark";
import styles from "./EmptyState.module.css";
import { GlassCard } from "./GlassCard";

export interface EmptyStateProps {
  title: string;
  description: string;
  icon?: ReactNode;
  illustration?: BrandIllustrationVariant;
  action?: ReactNode;
  headingLevel?: "h2" | "h3";
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  illustration,
  action,
  headingLevel = "h2",
  className,
}: EmptyStateProps) {
  const Heading = headingLevel;

  return (
    <GlassCard className={[styles.box, className ?? ""].filter(Boolean).join(" ")}>
      {illustration ? (
        <BrandIllustration size={84} variant={illustration} />
      ) : (
        <span aria-hidden="true" className={styles.icon}>
          {icon ?? <BrandMark animate={false} size={28} />}
        </span>
      )}
      <Heading className={styles.title}>{title}</Heading>
      <p className={styles.description}>{description}</p>
      {action && <div className={styles.action}>{action}</div>}
    </GlassCard>
  );
}
