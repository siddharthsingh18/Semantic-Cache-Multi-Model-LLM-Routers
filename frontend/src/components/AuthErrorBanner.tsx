import { Link } from "react-router-dom";
import { GatewayApiError, isAuthError } from "../lib/api";
import styles from "./AuthErrorBanner.module.css";
import { Badge } from "./Badge";
import { BrandIllustration } from "./BrandIllustrations";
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

function formatUserGatewayError(error: unknown): string {
  if (!(error instanceof GatewayApiError)) {
    return error instanceof Error
      ? `${error.message} Check your gateway connection and retry.`
      : "Gateway request failed because the server did not respond. Retry in a moment.";
  }
  switch (error.code) {
    case "auth":
      return `${error.message} Credentials were rejected or missing for this action — enter a valid key or admin token in Settings.`;
    case "spend_cap":
      return `${error.message} Tenant spend limit reached — raise the cap or switch tenant ID in Settings.`;
    case "rate_limit":
      return `${error.message} Request rate exceeded — ${error.retryAfterSec ? `wait ${String(error.retryAfterSec)} s and retry.` : "pause briefly and retry."}`;
    case "timeout":
      return `${error.message} Retry or send a shorter prompt.`;
    case "network":
      return error.message;
    case "validation":
      return `${error.message} Upstream returned an unexpected schema — confirm gateway server version and retry.`;
    default:
      return `${error.message} (HTTP ${String(error.status)}). Upstream handler failed — retry or inspect gateway logs.`;
  }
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
            <BrandIllustration size={52} variant="unauthorised" />
            <Badge tone="warning">HTTP {error.status}</Badge>
            <Heading className={styles.title}>{title ?? "Gateway access blocked"}</Heading>
          </div>
          <p className={styles.message}>
            {formatUserGatewayError(error)} Stored in session memory only.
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

  return (
    <ErrorState
      headingLevel={headingLevel}
      message={formatUserGatewayError(error)}
      onRetry={onRetry}
      retrying={retrying}
      title={title ?? "Gateway error"}
    />
  );
}
