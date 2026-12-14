import { BrandMark, type BrandMarkTone, type BrandMarkVariant } from "./BrandMark";
import styles from "./BrandMark.module.css";

export interface BrandLockupProps {
  layout?: "horizontal" | "stacked";
  size?: "sm" | "md" | "lg";
  variant?: BrandMarkVariant;
  tone?: BrandMarkTone;
  tagline?: string;
  animate?: boolean;
  className?: string;
}

export function BrandLockup({
  layout = "horizontal",
  size = "md",
  variant = "facet",
  tone = "gradient",
  tagline = "Cache · Guard · Router",
  animate = true,
  className,
}: BrandLockupProps) {
  const markSize = size === "sm" ? 24 : size === "lg" ? 44 : 32;
  const wordmarkSizeClass =
    size === "sm" ? styles.wordmarkSm : size === "lg" ? styles.wordmarkLg : styles.wordmarkMd;
  const toneClass =
    tone === "mono-dark" ? styles.monoDark : tone === "mono" ? styles.monoLight : styles.toned;

  return (
    <span
      className={[
        styles.lockup,
        layout === "stacked" ? styles.stacked : "",
        toneClass,
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <BrandMark animate={animate} size={markSize} tone={tone} variant={variant} />
      <span className={styles.wordmarkWrap}>
        <span className={[styles.wordmark, wordmarkSizeClass].join(" ")}>Oriel</span>
        {tagline && <span className={styles.tagline}>{tagline}</span>}
      </span>
    </span>
  );
}
