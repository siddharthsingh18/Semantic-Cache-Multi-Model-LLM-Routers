import { Link } from "react-router-dom";
import { isApiError } from "../lib/api";
import styles from "./AuthErrorBanner.module.css";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { ErrorState } from "./ErrorState";
import { GlassCard } from "./GlassCard";

export interface AuthErrorBannerProps {
  error: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  title?: string;
  headingLevel?: "h2" | "h3" | "h4";
}

export function AuthErrorBanner({
  error,
  onRetry,
  retrying = false,
  title,
  headingLevel = "h2",
}: AuthErrorBannerProps) {
  if (isApiError(error) && error.isAuthError) {
    const statusLabel = error.status ? `HTTP ${String(error.status)}` : "Auth required";
    const Heading = headingLevel;
    return (
      <GlassCard className={styles.card} role="alert" tint="violet">
        <div className={styles.headerRow}>
          <Badge tone="warning">{statusLabel}</Badge>
          <Heading className={styles.title}>{title ?? "Authentication required"}</Heading>
        </div>
        <p className={styles.message}>
          The gateway rejected this request because an API key or admin token is missing or invalid.
          Add your in-memory credentials in Settings and try again.
        </p>
        <p className={styles.detail}>{error.message}</p>
        <div className={styles.actions}>
          <Link className={styles.settingsLink} to="/settings">
            Go to Settings →
          </Link>
          {onRetry && (
            <Button loading={retrying} onClick={onRetry} variant="ghost">
              Retry
            </Button>
          )}
        </div>
      </GlassCard>
    );
  }

  const message = error instanceof Error ? error.message : "Unable to load data from the gateway.";
  return (
    <ErrorState
      headingLevel={headingLevel}
      message={message}
      onRetry={onRetry}
      retrying={retrying}
      title={title ?? "Request failed"}
    />
  );
}
