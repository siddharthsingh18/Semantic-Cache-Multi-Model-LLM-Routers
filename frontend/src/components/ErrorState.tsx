import { Badge } from "./Badge";
import { Button } from "./Button";
import styles from "./ErrorState.module.css";
import { StateIllustration } from "./StateIllustration";
import { StatusIcon } from "./StatusIcon";
import type { StateIllustrationKind } from "./errorIllustration";

export interface ErrorStateProps {
  illustration?: StateIllustrationKind | "none";
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  headingLevel?: "h2" | "h3" | "h4";
  className?: string;
}

export function ErrorState({
  illustration = "server-error",
  title = "View unavailable",
  message,
  onRetry,
  retryLabel = "Retry",
  retrying = false,
  headingLevel = "h2",
  className,
}: ErrorStateProps) {
  const classes = [styles.root, className ?? ""].filter(Boolean).join(" ");
  const Heading = headingLevel;

  return (
    <div className={classes} role="alert">
      {illustration !== "none" && (
        <div aria-hidden="true" className={styles.illustration}>
          <StateIllustration decorative kind={illustration} />
        </div>
      )}
      <Badge
        icon={<StatusIcon kind={illustration === "offline" ? "block" : "error"} />}
        tone={illustration === "offline" ? "warning" : "danger"}
      >
        {illustration === "offline" ? "Offline" : "Error"}
      </Badge>
      <Heading className={styles.title}>{title}</Heading>
      <p className={styles.message}>{message}</p>
      {onRetry && (
        <Button loading={retrying} onClick={onRetry} variant="ghost">
          {retryLabel}
        </Button>
      )}
    </div>
  );
}
