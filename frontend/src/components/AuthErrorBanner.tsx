import { Link } from "react-router-dom";
import { isAuthError } from "../lib/api";
import styles from "./AuthErrorBanner.module.css";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { ErrorState } from "./ErrorState";
import { GlassCard } from "./GlassCard";

export interface AuthErrorBannerProps {
  error: unknown;
  title?: string;
  onRetry?: () => void;
  retrying?: boolean;
  headingLevel?: "h2" | "h3";
}

export function AuthErrorBanner({
  error,
  title,
  onRetry,
  retrying = false,
  headingLevel = "h2",
}: AuthErrorBannerProps) {
  if (isAuthError(error)) {
    const Heading = headingLevel;
    return (
      <GlassCard className={styles.card} role="alert" tint="violet">
        <div className={styles.row}>
          <div className={styles.header}>
            <Badge tone="warning">HTTP {error.status}</Badge>
            <Heading className={styles.title}>{title ?? "Credentials required"}</Heading>
          </div>
          <p className={styles.message}>
            {error.message}. Add your API key or admin token in Settings (held in memory only).
          </p>
          <div className={styles.actions}>
            <Link className={styles.settingsLink} to="/settings">
              Open Settings →
            </Link>
            {onRetry && (
              <Button loading={retrying} onClick={onRetry} variant="ghost">
                Retry
              </Button>
            )}
          </div>
        </div>
      </GlassCard>
    );
  }

  const msg = error instanceof Error ? error.message : "Gateway request failed.";
  return (
    <ErrorState
      headingLevel={headingLevel}
      message={msg}
      onRetry={onRetry}
      retrying={retrying}
      title={title ?? "Gateway error"}
    />
  );
}
