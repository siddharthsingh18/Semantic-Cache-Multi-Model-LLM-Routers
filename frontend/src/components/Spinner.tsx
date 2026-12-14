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

  if (decorative) {
    return <span aria-hidden="true" className={classes} />;
  }

  return <span aria-label={label} className={classes} role="status" />;
}
