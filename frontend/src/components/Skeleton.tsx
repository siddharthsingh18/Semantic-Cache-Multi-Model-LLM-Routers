import type { CSSProperties } from "react";
import styles from "./Skeleton.module.css";

export type SkeletonVariant = "text" | "rect" | "circle";

export interface SkeletonProps {
  variant?: SkeletonVariant;
  width?: string;
  height?: string;
  className?: string;
}

export function Skeleton({ variant = "text", width = "100%", height, className }: SkeletonProps) {
  const style: CSSProperties = {
    width,
    ...(height ? { height } : {}),
  };

  const classes = [styles.skeleton, styles[variant], className ?? ""].filter(Boolean).join(" ");

  return <span aria-hidden="true" className={classes} style={style} />;
}
