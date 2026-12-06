import { Button } from "./Button";
import styles from "./ErrorState.module.css";

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  className?: string;
}

export function ErrorState({
  title = "Something went wrong",
  message,
  onRetry,
  retryLabel = "Try again",
  retrying = false,
  className,
}: ErrorStateProps) {
  const classes = [styles.root, className ?? ""].filter(Boolean).join(" ");

  return (
    <div className={classes} role="alert">
      <h3 className={styles.title}>{title}</h3>
      <p className={styles.message}>{message}</p>
      {onRetry && (
        <Button loading={retrying} onClick={onRetry} variant="ghost">
          {retryLabel}
        </Button>
      )}
    </div>
  );
}
