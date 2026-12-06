import styles from "./Spinner.module.css";

export type SpinnerSize = "sm" | "md" | "lg";

export interface SpinnerProps {
  size?: SpinnerSize;
  label?: string;
  decorative?: boolean;
  className?: string;
}

export function Spinner({
  size = "md",
  label = "Loading",
  decorative = false,
  className,
}: SpinnerProps) {
  const classes = [styles.spinner, styles[size], className ?? ""].filter(Boolean).join(" ");

  return (
    <span
      aria-hidden={decorative ? "true" : undefined}
      className={classes}
      role={decorative ? undefined : "status"}
    >
      <svg aria-hidden="true" className={styles.svg} fill="none" viewBox="0 0 24 24">
        <circle className={styles.track} cx="12" cy="12" r="9" strokeWidth="2.5" />
        <path className={styles.arc} d="M12 3a9 9 0 0 1 9 9" strokeWidth="2.5" />
      </svg>
      {!decorative && <span className={styles.srOnly}>{label}</span>}
    </span>
  );
}
