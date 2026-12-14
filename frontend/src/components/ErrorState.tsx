import { BrandIllustration, type BrandIllustrationVariant } from "./BrandIllustrations";
import { Button } from "./Button";
import styles from "./ErrorState.module.css";
import { GlassCard } from "./GlassCard";

export interface ErrorStateProps {
  title?: string;
  message: string;
  illustration?: BrandIllustrationVariant;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  headingLevel?: "h2" | "h3";
  className?: string;
}

export function ErrorState({
  title = "Unable to load view",
  message,
  illustration,
  onRetry,
  retryLabel = "Retry",
  retrying = false,
  headingLevel = "h2",
  className,
}: ErrorStateProps) {
  const Heading = headingLevel;
  const resolvedIllustration: BrandIllustrationVariant =
    illustration ??
    (/offline|network|unreachable|timeout/i.test(`${title} ${message}`)
      ? "offline"
      : "server-error");

  return (
    <GlassCard className={[styles.card, className ?? ""].filter(Boolean).join(" ")} role="alert">
      <div className={styles.row}>
        <div className={styles.lead}>
          <BrandIllustration size={56} variant={resolvedIllustration} />
          <div className={styles.copy}>
            <Heading className={styles.title}>{title}</Heading>
            <p className={styles.message}>{message}</p>
          </div>
        </div>
        {onRetry && (
          <Button loading={retrying} onClick={onRetry} variant="ghost">
            {retryLabel}
          </Button>
        )}
      </div>
    </GlassCard>
  );
}
