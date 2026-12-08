import type { ReactNode } from "react";
import { BrandMark } from "./BrandMark";
import styles from "./EmptyState.module.css";
import { StateIllustration } from "./StateIllustration";
import type { StateIllustrationKind } from "./errorIllustration";

export interface EmptyStateProps {
  illustration?: StateIllustrationKind;
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  headingLevel?: "h2" | "h3" | "h4";
  className?: string;
}

export function EmptyState({
  illustration,
  icon = <BrandMark animated decorative size={26} />,
  title,
  description,
  action,
  headingLevel = "h2",
  className,
}: EmptyStateProps) {
  const classes = [styles.root, className ?? ""].filter(Boolean).join(" ");
  const Heading = headingLevel;

  return (
    <section aria-label={title} className={classes}>
      {illustration ? (
        <div aria-hidden="true" className={styles.illustration}>
          <StateIllustration decorative kind={illustration} />
        </div>
      ) : (
        icon && (
          <div aria-hidden="true" className={styles.icon}>
            {icon}
          </div>
        )
      )}
      <Heading className={styles.title}>{title}</Heading>
      {description && <p className={styles.description}>{description}</p>}
      {action && <div className={styles.action}>{action}</div>}
    </section>
  );
}
