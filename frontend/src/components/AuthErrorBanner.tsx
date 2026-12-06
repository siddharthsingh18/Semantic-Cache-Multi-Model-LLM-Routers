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
}

export function AuthErrorBanner({ error, onRetry, retrying = false, title }: AuthErrorBannerProps) {
  if (isApiError(error) && error.isAuthError) {
    const statusLabel = error.status ? `HTTP ${String(error.status)}` : "Auth required";
    return (
      <GlassCard className={styles.card} role="alert" tint="violet">
        <div className={styles.headerRow}>
          <Badge tone="warning">{statusLabel}</Badge>
          <h3 className={styles.title}>{title ?? "Authentication required"}</h3>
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
      message={message}
      onRetry={onRetry}
      retrying={retrying}
      title={title ?? "Request failed"}
    />
  );
}
