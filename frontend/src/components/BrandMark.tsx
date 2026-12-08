import { useId } from "react";
import { useReducedMotion } from "../lib/useReducedMotion";
import styles from "./BrandMark.module.css";

export type BrandMarkVariant = "biconvex" | "slotted" | "wedge";
export type BrandMarkTone = "color" | "mono-light" | "mono-dark";
export type BrandMarkSurface = "dark" | "aurora" | "white";

export interface BrandMarkProps {
  /** Conceptual SVG option; "biconvex" is the selected primary gateway lens mark. */
  variant?: BrandMarkVariant;
  tone?: BrandMarkTone;
  surface?: BrandMarkSurface;
  /** Size in px (supports micro 16px favicons up to 400px showcase specimens). */
  size?: number | string;
  /** Draws strokes over 700ms on mount and runs subtle idle light sweep unless reduced motion. */
  animated?: boolean;
  /** Runs continuous optical pulse/stream animation when indicating active loading. */
  loading?: boolean;
  decorative?: boolean;
  label?: string;
  className?: string;
}

export function BrandMark({
  variant = "biconvex",
  tone = "color",
  surface = "dark",
  size = 32,
  animated = true,
  loading = false,
  decorative = false,
  label = "LLM Gateway optical lens mark",
  className,
}: BrandMarkProps) {
  const uid = useId().replace(/:/g, "");
  const reducedMotion = useReducedMotion();
  const runMotion = animated && !reducedMotion;

  const toneClass =
    tone === "mono-light"
      ? styles.toneMonoLight
      : tone === "mono-dark"
        ? styles.toneMonoDark
        : surface === "white"
          ? styles.surfaceWhite
          : styles.toneColor;

  const classes = [
    styles.mark,
    toneClass,
    runMotion ? styles.animated : styles.static,
    loading && !reducedMotion ? styles.loading : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const inputGradId = `${uid}-in`;
  const lensGradId = `${uid}-lens`;
  const sweepGradId = `${uid}-sweep`;
  const cacheGradId = `${uid}-cache`;
  const smallGradId = `${uid}-small`;
  const largeGradId = `${uid}-large`;
  const clipId = `${uid}-clip`;

  const monoStroke = tone === "mono-light" || tone === "mono-dark";

  return (
    <svg
      aria-hidden={decorative ? "true" : undefined}
      aria-label={decorative ? undefined : label}
      className={classes}
      data-animated={runMotion ? "true" : "false"}
      data-loading={loading ? "true" : "false"}
      data-tone={tone}
      data-variant={variant}
      height={size}
      role={decorative ? undefined : "img"}
      viewBox="0 0 64 64"
      width={size}
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={inputGradId}
          x1="5"
          x2="24"
          y1="32"
          y2="32"
        >
          <stop offset="0%" stopColor="var(--brand-stop-in-start)" stopOpacity="0.35" />
          <stop offset="100%" stopColor="var(--brand-stop-in-end)" />
        </linearGradient>

        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={lensGradId}
          x1="22"
          x2="40"
          y1="10"
          y2="54"
        >
          <stop offset="0%" stopColor="var(--brand-stop-cache)" stopOpacity="0.38" />
          <stop offset="52%" stopColor="var(--brand-stop-in-end)" stopOpacity="0.24" />
          <stop offset="100%" stopColor="var(--brand-stop-large)" stopOpacity="0.4" />
        </linearGradient>

        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={sweepGradId}
          x1="0"
          x2="22"
          y1="0"
          y2="16"
        >
          <stop offset="0%" stopColor="var(--brand-sweep-color)" stopOpacity="0" />
          <stop offset="50%" stopColor="var(--brand-sweep-color)" stopOpacity="0.48" />
          <stop offset="100%" stopColor="var(--brand-sweep-color)" stopOpacity="0" />
        </linearGradient>

        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={cacheGradId}
          x1="38"
          x2="58"
          y1="25"
          y2="14"
        >
          <stop offset="0%" stopColor="var(--brand-stop-in-end)" />
          <stop offset="100%" stopColor="var(--brand-stop-cache)" />
        </linearGradient>

        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={smallGradId}
          x1="39"
          x2="59"
          y1="32"
          y2="32"
        >
          <stop offset="0%" stopColor="var(--brand-stop-in-end)" />
          <stop offset="100%" stopColor="var(--brand-stop-small)" />
        </linearGradient>

        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={largeGradId}
          x1="38"
          x2="58"
          y1="39"
          y2="50"
        >
          <stop offset="0%" stopColor="var(--brand-stop-in-end)" />
          <stop offset="100%" stopColor="var(--brand-stop-large)" />
        </linearGradient>

        <clipPath id={clipId}>
          {variant === "biconvex" && <path d="M31 10 C22 20 22 44 31 54 C40 44 40 20 31 10 Z" />}
          {variant === "slotted" && <circle cx="31" cy="32" r="16" />}
          {variant === "wedge" && <polygon points="24,11 40,20 40,44 24,53" />}
        </clipPath>
      </defs>

      {variant === "biconvex" && (
        <>
          {/* Incoming prompt ray */}
          <path
            className={`${styles.strokePath} ${styles.strokeInput}`}
            d="M5 32 L24 32"
            pathLength={100}
            stroke={monoStroke ? "currentColor" : `url(#${inputGradId})`}
            strokeLinecap="round"
            strokeWidth="4.25"
          />

          {/* Biconvex refractive lens */}
          <path
            className={styles.lensBody}
            d="M31 10 C22 20 22 44 31 54 C40 44 40 20 31 10 Z"
            fill={monoStroke ? "currentColor" : `url(#${lensGradId})`}
            fillOpacity={monoStroke ? 0.14 : 1}
          />
          {runMotion && (
            <g clipPath={`url(#${clipId})`}>
              <rect
                className={styles.lightSweep}
                fill={`url(#${sweepGradId})`}
                height="64"
                width="22"
                x="-12"
                y="0"
              />
            </g>
          )}
          <path
            className={`${styles.strokePath} ${styles.strokeLens}`}
            d="M31 10 C22 20 22 44 31 54 C40 44 40 20 31 10 Z"
            fill="none"
            pathLength={100}
            stroke={monoStroke ? "currentColor" : "var(--brand-stop-in-end)"}
            strokeLinejoin="round"
            strokeWidth="3.25"
          />

          {/* Three split output streams: Cache (top), Small (mid), Large (bottom) */}
          <path
            className={`${styles.strokePath} ${styles.strokeOut1}`}
            d="M38 25 C46 21 51 16 58 14"
            fill="none"
            pathLength={100}
            stroke={monoStroke ? "currentColor" : `url(#${cacheGradId})`}
            strokeLinecap="round"
            strokeWidth="4.25"
          />
          <path
            className={`${styles.strokePath} ${styles.strokeOut2}`}
            d="M39 32 L59 32"
            fill="none"
            pathLength={100}
            stroke={monoStroke ? "currentColor" : `url(#${smallGradId})`}
            strokeLinecap="round"
            strokeWidth="4.25"
          />
          <path
            className={`${styles.strokePath} ${styles.strokeOut3}`}
            d="M38 39 C46 43 51 48 58 50"
            fill="none"
            pathLength={100}
            stroke={monoStroke ? "currentColor" : `url(#${largeGradId})`}
            strokeLinecap="round"
            strokeWidth="4.25"
          />
        </>
      )}

      {variant === "slotted" && (
        <>
          <path
            className={`${styles.strokePath} ${styles.strokeInput}`}
            d="M5 32 L15 32"
            fill="none"
            pathLength={100}
            stroke={monoStroke ? "currentColor" : `url(#${inputGradId})`}
            strokeLinecap="round"
            strokeWidth="4"
          />
          <circle
            className={styles.lensBody}
            cx="31"
            cy="32"
            fill={monoStroke ? "currentColor" : `url(#${lensGradId})`}
            fillOpacity={monoStroke ? 0.14 : 1}
            r="16"
          />
          <path
            className={`${styles.strokePath} ${styles.strokeLens}`}
            d="M42.5 20.5 A16 16 0 1 0 42.5 43.5"
            fill="none"
            pathLength={100}
            stroke={monoStroke ? "currentColor" : "var(--brand-stop-in-end)"}
            strokeLinecap="round"
            strokeWidth="3.5"
          />
          <line
            className={`${styles.strokePath} ${styles.strokeLens}`}
            pathLength={100}
            stroke={monoStroke ? "currentColor" : "var(--brand-stop-cache)"}
            strokeLinecap="round"
            strokeWidth="3"
            x1="28"
            x2="28"
            y1="23"
            y2="41"
          />
          <path
            className={`${styles.strokePath} ${styles.strokeOut1}`}
            d="M39 24 L57 14"
            fill="none"
            pathLength={100}
            stroke={monoStroke ? "currentColor" : `url(#${cacheGradId})`}
            strokeLinecap="round"
            strokeWidth="4"
          />
          <path
            className={`${styles.strokePath} ${styles.strokeOut2}`}
            d="M40 32 L58 32"
            fill="none"
            pathLength={100}
            stroke={monoStroke ? "currentColor" : `url(#${smallGradId})`}
            strokeLinecap="round"
            strokeWidth="4"
          />
          <path
            className={`${styles.strokePath} ${styles.strokeOut3}`}
            d="M39 40 L57 50"
            fill="none"
            pathLength={100}
            stroke={monoStroke ? "currentColor" : `url(#${largeGradId})`}
            strokeLinecap="round"
            strokeWidth="4"
          />
        </>
      )}

      {variant === "wedge" && (
        <>
          <path
            className={`${styles.strokePath} ${styles.strokeInput}`}
            d="M5 32 L23 32"
            fill="none"
            pathLength={100}
            stroke={monoStroke ? "currentColor" : `url(#${inputGradId})`}
            strokeLinecap="round"
            strokeWidth="4.25"
          />
          <polygon
            className={styles.lensBody}
            fill={monoStroke ? "currentColor" : `url(#${lensGradId})`}
            fillOpacity={monoStroke ? 0.14 : 1}
            points="23,11 40,21 40,43 23,53"
          />
          <polygon
            className={`${styles.strokePath} ${styles.strokeLens}`}
            fill="none"
            pathLength={100}
            points="23,11 40,21 40,43 23,53"
            stroke={monoStroke ? "currentColor" : "var(--brand-stop-in-end)"}
            strokeLinejoin="round"
            strokeWidth="3.25"
          />
          <path
            className={`${styles.strokePath} ${styles.strokeOut1}`}
            d="M40 23 L58 14"
            fill="none"
            pathLength={100}
            stroke={monoStroke ? "currentColor" : `url(#${cacheGradId})`}
            strokeLinecap="round"
            strokeWidth="4.25"
          />
          <path
            className={`${styles.strokePath} ${styles.strokeOut2}`}
            d="M40 32 L59 32"
            fill="none"
            pathLength={100}
            stroke={monoStroke ? "currentColor" : `url(#${smallGradId})`}
            strokeLinecap="round"
            strokeWidth="4.25"
          />
          <path
            className={`${styles.strokePath} ${styles.strokeOut3}`}
            d="M40 41 L58 50"
            fill="none"
            pathLength={100}
            stroke={monoStroke ? "currentColor" : `url(#${largeGradId})`}
            strokeLinecap="round"
            strokeWidth="4.25"
          />
        </>
      )}
    </svg>
  );
}

export interface BrandLockupProps {
  layout?: "horizontal" | "stacked";
  tone?: BrandMarkTone;
  surface?: BrandMarkSurface;
  size?: "sm" | "md" | "lg";
  animated?: boolean;
  subtitle?: string;
  className?: string;
}

export function BrandLockup({
  layout = "horizontal",
  tone = "color",
  surface = "dark",
  size = "md",
  animated = true,
  subtitle,
  className,
}: BrandLockupProps) {
  const iconSize = size === "sm" ? 24 : size === "lg" ? 44 : 30;
  const rootClasses = [
    styles.lockup,
    layout === "stacked" ? styles.lockupStacked : styles.lockupHorizontal,
    size === "sm" ? styles.lockupSm : size === "lg" ? styles.lockupLg : styles.lockupMd,
    surface === "white" ? styles.lockupOnWhite : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={rootClasses} data-layout={layout}>
      <BrandMark animated={animated} decorative size={iconSize} surface={surface} tone={tone} />
      <span className={styles.wordmarkGroup}>
        <span className={styles.wordmark}>LLM Gateway</span>
        {subtitle && <span className={styles.wordmarkSub}>{subtitle}</span>}
      </span>
    </span>
  );
}
