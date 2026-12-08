import { Link } from "react-router-dom";
import { isApiError } from "../lib/api";
import styles from "./AuthErrorBanner.module.css";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { ErrorState } from "./ErrorState";
import { GlassCard } from "./GlassCard";
import { StateIllustration } from "./StateIllustration";
import { StatusIcon } from "./StatusIcon";
import { classifyErrorIllustration } from "./errorIllustration";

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
        <div className={styles.authLayout}>
          <div className={styles.authContent}>
            <div className={styles.headerRow}>
              <Badge icon={<StatusIcon kind="block" />} tone="warning">
                {statusLabel}
              </Badge>
              <Heading className={styles.title}>{title ?? "Credentials required"}</Heading>
            </div>
            <p className={styles.message}>
              Missing or invalid API key or admin token. Add credentials in Settings.
            </p>
            <p className={styles.detail}>{error.message}</p>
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
          <div aria-hidden="true" className={styles.illustration}>
            <StateIllustration decorative kind="unauthorised" size={98} />
          </div>
        </div>
      </GlassCard>
    );
  }

  const message = error instanceof Error ? error.message : "Gateway did not respond.";
  const illustrationKind = classifyErrorIllustration(error);
  return (
    <ErrorState
      headingLevel={headingLevel}
      illustration={illustrationKind}
      message={message}
      onRetry={onRetry}
      retrying={retrying}
      title={title ?? (illustrationKind === "offline" ? "Gateway offline" : "Request failed")}
    />
  );
}
