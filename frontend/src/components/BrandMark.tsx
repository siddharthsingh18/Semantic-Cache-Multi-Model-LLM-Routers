import { useId } from "react";
import { useReducedMotion } from "../lib/useMediaQuery";
import styles from "./BrandMark.module.css";

export type BrandMarkVariant = "facet" | "monolith" | "aperture";
export type BrandMarkTone = "gradient" | "mono" | "mono-dark";

export interface BrandMarkProps {
  variant?: BrandMarkVariant;
  tone?: BrandMarkTone;
  size?: number | string;
  animate?: boolean;
  label?: string;
  className?: string;
}

export function BrandMark({
  variant = "facet",
  tone = "gradient",
  size = 32,
  animate = true,
  label,
  className,
}: BrandMarkProps) {
  const uid = useId().replace(/:/g, "");
  const reducedMotion = useReducedMotion();
  const shouldAnimate = animate && !reducedMotion;

  const ringGradId = `oriel-ring-${uid}`;
  const beamCacheId = `oriel-cache-${uid}`;
  const beamSmallId = `oriel-small-${uid}`;
  const beamLargeId = `oriel-large-${uid}`;
  const sweepId = `oriel-sweep-${uid}`;

  const toneClass =
    tone === "mono" ? styles.monoLight : tone === "mono-dark" ? styles.monoDark : styles.toned;

  const strokePrimary = tone === "gradient" ? `url(#${ringGradId})` : "currentColor";
  const cacheStroke = tone === "gradient" ? `url(#${beamCacheId})` : "currentColor";
  const smallStroke = tone === "gradient" ? `url(#${beamSmallId})` : "currentColor";
  const largeStroke = tone === "gradient" ? `url(#${beamLargeId})` : "currentColor";

  const rootClass = [
    styles.mark,
    toneClass,
    shouldAnimate ? styles.animated : styles.staticMark,
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const svgSize = typeof size === "number" ? `${String(size)}px` : size;

  return (
    <svg
      aria-hidden={label ? undefined : true}
      aria-label={label}
      className={rootClass}
      data-animate={shouldAnimate ? "true" : "false"}
      data-tone={tone}
      data-variant={variant}
      fill="none"
      height={svgSize}
      role={label ? "img" : undefined}
      style={{ width: svgSize, height: svgSize }}
      viewBox="0 0 48 48"
      width={svgSize}
    >
      <defs>
        <linearGradient
          id={ringGradId}
          x1="6"
          x2="42"
          y1="6"
          y2="42"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" style={{ stopColor: "var(--color-accent-teal)" }} />
          <stop offset="52%" style={{ stopColor: "var(--color-accent-violet)" }} />
          <stop offset="100%" style={{ stopColor: "var(--color-accent-magenta)" }} />
        </linearGradient>
        <linearGradient
          id={beamCacheId}
          x1="18"
          x2="42"
          y1="24"
          y2="11"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" style={{ stopColor: "var(--color-accent-violet)" }} />
          <stop offset="100%" style={{ stopColor: "var(--color-accent-teal)" }} />
        </linearGradient>
        <linearGradient
          id={beamSmallId}
          x1="18"
          x2="43"
          y1="24"
          y2="24"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" style={{ stopColor: "var(--color-accent-magenta)" }} />
          <stop offset="100%" style={{ stopColor: "var(--color-accent-violet)" }} />
        </linearGradient>
        <linearGradient
          id={beamLargeId}
          x1="18"
          x2="42"
          y1="24"
          y2="37"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" style={{ stopColor: "var(--color-accent-violet)" }} />
          <stop offset="100%" style={{ stopColor: "var(--color-accent-indigo)" }} />
        </linearGradient>
        <linearGradient id={sweepId} x1="0%" x2="100%" y1="0%" y2="0%">
          <stop offset="0%" stopColor="rgba(255,255,255,0)" />
          <stop offset="50%" stopColor="rgba(255,255,255,0.42)" />
          <stop offset="100%" stopColor="rgba(255,255,255,0)" />
        </linearGradient>
      </defs>

      {variant === "facet" && (
        <>
          <path
            className={styles.strokeRing}
            d="M 28.5 7.2 A 17.5 17.5 0 1 0 28.5 40.8"
            pathLength={100}
            stroke={strokePrimary}
            strokeLinecap="round"
            strokeWidth="3.2"
          />
          <path
            className={styles.strokeLens}
            d="M 19 10.5 L 19 37.5"
            pathLength={100}
            stroke={strokePrimary}
            strokeLinecap="round"
            strokeOpacity="0.88"
            strokeWidth="2.8"
          />
          <path
            className={styles.strokeIn}
            d="M 5 24 L 19 24"
            pathLength={100}
            stroke={strokePrimary}
            strokeLinecap="round"
            strokeWidth="3.2"
          />
          <path
            className={styles.strokeOutA}
            d="M 19 24 C 26 24, 29 12.5, 41.5 12.5"
            pathLength={100}
            stroke={cacheStroke}
            strokeLinecap="round"
            strokeWidth="3.2"
          />
          <path
            className={styles.strokeOutB}
            d="M 19 24 L 42.5 24"
            pathLength={100}
            stroke={smallStroke}
            strokeLinecap="round"
            strokeWidth="3.2"
          />
          <path
            className={styles.strokeOutC}
            d="M 19 24 C 26 24, 29 35.5, 41.5 35.5"
            pathLength={100}
            stroke={largeStroke}
            strokeLinecap="round"
            strokeWidth="3.2"
          />
          <circle
            className={styles.nodeCore}
            cx="19"
            cy="24"
            fill={tone === "gradient" ? "var(--color-accent-teal)" : "currentColor"}
            r="3.2"
          />
          {shouldAnimate && (
            <path
              className={styles.lightSweep}
              d="M 5 24 L 42.5 24"
              stroke={`url(#${sweepId})`}
              strokeLinecap="round"
              strokeWidth="3.6"
            />
          )}
        </>
      )}

      {variant === "monolith" && (
        <>
          <polygon
            className={styles.strokeRing}
            pathLength={100}
            points="16,9 30,24 16,39 9,24"
            stroke={strokePrimary}
            strokeLinejoin="round"
            strokeWidth="3"
          />
          <path
            className={styles.strokeIn}
            d="M 4 24 L 13 24"
            pathLength={100}
            stroke={strokePrimary}
            strokeLinecap="round"
            strokeWidth="3"
          />
          <path
            className={styles.strokeOutA}
            d="M 27 16 L 42 13"
            pathLength={100}
            stroke={cacheStroke}
            strokeLinecap="round"
            strokeWidth="3"
          />
          <path
            className={styles.strokeOutB}
            d="M 30 24 L 43 24"
            pathLength={100}
            stroke={smallStroke}
            strokeLinecap="round"
            strokeWidth="3"
          />
          <path
            className={styles.strokeOutC}
            d="M 27 32 L 42 35"
            pathLength={100}
            stroke={largeStroke}
            strokeLinecap="round"
            strokeWidth="3"
          />
        </>
      )}

      {variant === "aperture" && (
        <>
          <circle
            className={styles.strokeRing}
            cx="18"
            cy="24"
            pathLength={100}
            r="11.5"
            stroke={strokePrimary}
            strokeWidth="3"
          />
          <circle
            className={styles.nodeCore}
            cx="18"
            cy="24"
            fill={tone === "gradient" ? "var(--color-accent-teal)" : "currentColor"}
            r="3.5"
          />
          <path
            className={styles.strokeOutA}
            d="M 24 16 C 31 12, 36 12, 42 12"
            pathLength={100}
            stroke={cacheStroke}
            strokeLinecap="round"
            strokeWidth="3"
          />
          <path
            className={styles.strokeOutB}
            d="M 29.5 24 L 43 24"
            pathLength={100}
            stroke={smallStroke}
            strokeLinecap="round"
            strokeWidth="3"
          />
          <path
            className={styles.strokeOutC}
            d="M 24 32 C 31 36, 36 36, 42 36"
            pathLength={100}
            stroke={largeStroke}
            strokeLinecap="round"
            strokeWidth="3"
          />
        </>
      )}
    </svg>
  );
}
