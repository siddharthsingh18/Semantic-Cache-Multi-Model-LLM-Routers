import { Button } from "./Button";
import styles from "./ErrorState.module.css";

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  headingLevel?: "h2" | "h3" | "h4";
  className?: string;
}

export function ErrorState({
  title = "Something went wrong",
  message,
  onRetry,
  retryLabel = "Try again",
  retrying = false,
  headingLevel = "h2",
  className,
}: ErrorStateProps) {
  const classes = [styles.root, className ?? ""].filter(Boolean).join(" ");
  const Heading = headingLevel;

  return (
    <div className={classes} role="alert">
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
