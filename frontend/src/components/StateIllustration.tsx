import { useId } from "react";
import type { StateIllustrationKind } from "./errorIllustration";
import styles from "./StateIllustration.module.css";

export interface StateIllustrationProps {
  kind: StateIllustrationKind;
  size?: number;
  decorative?: boolean;
  label?: string;
  className?: string;
}

const DEFAULT_LABELS: Record<StateIllustrationKind, string> = {
  "empty-dashboard": "Gateway lens awaiting traffic illustration",
  "empty-log": "Empty request ledger illustration",
  offline: "Offline gateway signal illustration",
  "server-error": "Gateway server error wave illustration",
  unauthorised: "Locked credential seal illustration",
};

export function StateIllustration({
  kind,
  size = 112,
  decorative = true,
  label,
  className,
}: StateIllustrationProps) {
  const uid = useId().replace(/:/g, "");
  const width = size;
  const height = Math.round((size * 88) / 140);
  const classes = [styles.svg, className ?? ""].filter(Boolean).join(" ");

  const haloId = `${uid}-halo`;
  const lensId = `${uid}-lens`;
  const accentGradId = `${uid}-accent`;
  const warmGradId = `${uid}-warm`;
  const dangerGradId = `${uid}-danger`;
  const slabId = `${uid}-slab`;

  return (
    <svg
      aria-hidden={decorative ? "true" : undefined}
      aria-label={decorative ? undefined : (label ?? DEFAULT_LABELS[kind])}
      className={classes}
      data-illustration={kind}
      height={height}
      role={decorative ? undefined : "img"}
      viewBox="0 0 140 88"
      width={width}
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <radialGradient cx="50%" cy="50%" id={haloId} r="50%">
          <stop offset="0%" stopColor="var(--color-accent-primary)" stopOpacity="0.28" />
          <stop offset="55%" stopColor="var(--color-accent-secondary)" stopOpacity="0.1" />
          <stop offset="100%" stopColor="var(--color-accent-primary)" stopOpacity="0" />
        </radialGradient>

        <linearGradient id={lensId} x1="0%" x2="100%" y1="0%" y2="100%">
          <stop offset="0%" stopColor="var(--color-tier-cache)" stopOpacity="0.34" />
          <stop offset="52%" stopColor="var(--color-accent-primary)" stopOpacity="0.24" />
          <stop offset="100%" stopColor="var(--color-tier-large)" stopOpacity="0.32" />
        </linearGradient>

        <linearGradient id={accentGradId} x1="0%" x2="100%" y1="50%" y2="50%">
          <stop offset="0%" stopColor="var(--color-accent-primary)" stopOpacity="0.25" />
          <stop offset="50%" stopColor="var(--color-tier-cache)" stopOpacity="0.92" />
          <stop offset="100%" stopColor="var(--color-accent-secondary)" stopOpacity="0.82" />
        </linearGradient>

        <linearGradient id={warmGradId} x1="0%" x2="100%" y1="0%" y2="100%">
          <stop offset="0%" stopColor="var(--color-status-warning)" stopOpacity="0.95" />
          <stop offset="100%" stopColor="var(--color-accent-secondary)" stopOpacity="0.82" />
        </linearGradient>

        <linearGradient id={dangerGradId} x1="0%" x2="100%" y1="0%" y2="100%">
          <stop offset="0%" stopColor="var(--color-status-warning)" stopOpacity="0.9" />
          <stop offset="52%" stopColor="var(--color-status-danger)" stopOpacity="0.95" />
          <stop offset="100%" stopColor="var(--color-accent-secondary)" stopOpacity="0.88" />
        </linearGradient>

        <linearGradient id={slabId} x1="0%" x2="100%" y1="0%" y2="0%">
          <stop offset="0%" stopColor="var(--color-accent-primary)" stopOpacity="0.22" />
          <stop offset="100%" stopColor="var(--color-tier-cache)" stopOpacity="0.08" />
        </linearGradient>
      </defs>

      {kind === "empty-dashboard" && (
        <>
          <ellipse cx="70" cy="44" fill={`url(#${haloId})`} rx="56" ry="34" />
          <line
            stroke="var(--color-accent-primary)"
            strokeDasharray="3 4"
            strokeLinecap="round"
            strokeOpacity="0.55"
            strokeWidth="2.2"
            x1="18"
            x2="52"
            y1="44"
            y2="44"
          />
          <circle cx="20" cy="44" fill="var(--color-accent-primary)" fillOpacity="0.55" r="2.6" />
          <path
            d="M70 14 C57 26 57 62 70 74 C83 62 83 26 70 14 Z"
            fill={`url(#${lensId})`}
            stroke="var(--color-accent-primary)"
            strokeOpacity="0.85"
            strokeWidth="2.2"
          />
          <path
            d="M65 25 C61 34 61 52 65 61"
            fill="none"
            stroke="#ffffff"
            strokeLinecap="round"
            strokeOpacity="0.34"
            strokeWidth="1.5"
          />
          <path
            d="M84 34 C96 28 106 23 120 20"
            fill="none"
            stroke="var(--color-tier-cache)"
            strokeDasharray="3 4"
            strokeLinecap="round"
            strokeOpacity="0.8"
            strokeWidth="2.2"
          />
          <path
            d="M86 44 L122 44"
            fill="none"
            stroke="var(--color-tier-small)"
            strokeDasharray="3 4"
            strokeLinecap="round"
            strokeOpacity="0.72"
            strokeWidth="2.2"
          />
          <path
            d="M84 54 C96 60 106 65 120 68"
            fill="none"
            stroke="var(--color-tier-large)"
            strokeDasharray="3 4"
            strokeLinecap="round"
            strokeOpacity="0.72"
            strokeWidth="2.2"
          />
          <circle cx="121" cy="20" fill="var(--color-tier-cache)" fillOpacity="0.85" r="2.5" />
          <circle cx="122" cy="44" fill="var(--color-tier-small)" fillOpacity="0.75" r="2.2" />
          <circle cx="121" cy="68" fill="var(--color-tier-large)" fillOpacity="0.75" r="2.2" />
        </>
      )}

      {kind === "empty-log" && (
        <>
          <ellipse cx="70" cy="44" fill={`url(#${haloId})`} rx="52" ry="30" />
          <rect
            fill={`url(#${slabId})`}
            height="14"
            rx="7"
            stroke="var(--color-border-strong)"
            strokeOpacity="0.65"
            strokeWidth="1.4"
            width="78"
            x="22"
            y="18"
          />
          <rect
            fill="var(--color-bg-surface-subtle)"
            height="14"
            rx="7"
            stroke="var(--color-border-strong)"
            strokeOpacity="0.45"
            strokeWidth="1.4"
            width="66"
            x="22"
            y="37"
          />
          <rect
            fill="var(--color-bg-surface-subtle)"
            height="14"
            rx="7"
            stroke="var(--color-border-strong)"
            strokeOpacity="0.3"
            strokeWidth="1.4"
            width="52"
            x="22"
            y="56"
          />
          <line
            stroke="var(--color-accent-primary)"
            strokeLinecap="round"
            strokeOpacity="0.55"
            strokeWidth="2"
            x1="31"
            x2="66"
            y1="25"
            y2="25"
          />
          <line
            stroke="var(--color-text-muted)"
            strokeLinecap="round"
            strokeOpacity="0.38"
            strokeWidth="2"
            x1="31"
            x2="58"
            y1="44"
            y2="44"
          />
          <circle
            cx="96"
            cy="46"
            fill={`url(#${lensId})`}
            r="17"
            stroke={`url(#${accentGradId})`}
            strokeWidth="2.2"
          />
          <line
            stroke="var(--color-tier-cache)"
            strokeLinecap="round"
            strokeWidth="2.6"
            x1="108.5"
            x2="119"
            y1="58.5"
            y2="69"
          />
          <circle cx="96" cy="46" fill="var(--color-tier-cache)" fillOpacity="0.65" r="3" />
        </>
      )}

      {kind === "offline" && (
        <>
          <ellipse cx="70" cy="44" fill={`url(#${haloId})`} rx="54" ry="32" />
          <path
            d="M34 24 C26 32 26 56 34 64 C42 56 42 32 34 24 Z"
            fill={`url(#${lensId})`}
            stroke="var(--color-accent-primary)"
            strokeWidth="2.2"
          />
          <circle
            cx="106"
            cy="44"
            fill={`url(#${lensId})`}
            r="12"
            stroke="var(--color-tier-small)"
            strokeOpacity="0.85"
            strokeWidth="2.2"
          />
          <path
            d="M49 34 C54 39 54 49 49 54"
            fill="none"
            stroke="var(--color-accent-primary)"
            strokeLinecap="round"
            strokeOpacity="0.7"
            strokeWidth="2"
          />
          <path
            d="M91 34 C86 39 86 49 91 54"
            fill="none"
            stroke="var(--color-tier-small)"
            strokeLinecap="round"
            strokeOpacity="0.7"
            strokeWidth="2"
          />
          <line
            stroke="var(--color-status-warning)"
            strokeLinecap="round"
            strokeWidth="2.4"
            x1="64"
            x2="76"
            y1="38"
            y2="50"
          />
          <line
            stroke="var(--color-status-warning)"
            strokeLinecap="round"
            strokeWidth="2.4"
            x1="76"
            x2="64"
            y1="38"
            y2="50"
          />
        </>
      )}

      {kind === "server-error" && (
        <>
          <ellipse cx="70" cy="44" fill={`url(#${haloId})`} rx="54" ry="32" />
          <path
            d="M70 15 C56 27 56 61 70 73 C84 61 84 27 70 15 Z"
            fill={`url(#${lensId})`}
            stroke={`url(#${dangerGradId})`}
            strokeWidth="2.2"
          />
          <path
            d="M22 44 L47 44 L55 31 L65 55 L75 30 L85 52 L93 44 L118 44"
            fill="none"
            stroke={`url(#${dangerGradId})`}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2.5"
          />
          <circle cx="118" cy="44" fill="var(--color-status-danger)" r="2.6" />
        </>
      )}

      {kind === "unauthorised" && (
        <>
          <ellipse cx="70" cy="44" fill={`url(#${haloId})`} rx="52" ry="32" />
          <path
            d="M70 13 L98 24 V44 C98 59 85 70 70 75 C55 70 42 59 42 44 V24 Z"
            fill={`url(#${lensId})`}
            stroke={`url(#${warmGradId})`}
            strokeLinejoin="round"
            strokeWidth="2.2"
          />
          <circle
            cx="70"
            cy="40"
            fill="none"
            stroke="var(--color-status-warning)"
            strokeWidth="2.2"
            r="6.5"
          />
          <path
            d="M70 46.5 V56"
            stroke="var(--color-status-warning)"
            strokeLinecap="round"
            strokeWidth="2.6"
          />
          <path
            d="M26 30 C30 22 36 17 44 14 M114 30 C110 22 104 17 96 14"
            fill="none"
            stroke="var(--color-accent-primary)"
            strokeLinecap="round"
            strokeOpacity="0.45"
            strokeWidth="1.8"
          />
        </>
      )}
    </svg>
  );
}
