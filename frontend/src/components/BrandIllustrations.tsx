import { useId } from "react";

export type BrandIllustrationVariant =
  "empty-dashboard" | "no-log-rows" | "offline" | "server-error" | "unauthorised";

export interface BrandIllustrationProps {
  variant: BrandIllustrationVariant;
  size?: number;
  label?: string;
  className?: string;
}

/**
 * Original vector illustrations in Oriel's prismatic lens style using CSS token
 * gradients across calm empty, offline, fault, and auth-required states.
 */
export function BrandIllustration({
  variant,
  size = 96,
  label,
  className,
}: BrandIllustrationProps) {
  const uid = useId().replace(/:/g, "");
  const gradMain = `oriel-ill-main-${uid}`;
  const gradWarm = `oriel-ill-warm-${uid}`;

  return (
    <svg
      aria-hidden={label ? undefined : true}
      aria-label={label}
      className={className}
      data-illustration={variant}
      fill="none"
      height={size}
      role={label ? "img" : undefined}
      style={{ width: size, height: size, flexShrink: 0 }}
      viewBox="0 0 96 96"
      width={size}
    >
      <defs>
        <linearGradient id={gradMain} x1="8" x2="88" y1="12" y2="84" gradientUnits="userSpaceOnUse">
          <stop offset="0%" style={{ stopColor: "var(--color-accent-teal)" }} />
          <stop offset="52%" style={{ stopColor: "var(--color-accent-violet)" }} />
          <stop offset="100%" style={{ stopColor: "var(--color-accent-magenta)" }} />
        </linearGradient>
        <linearGradient
          id={gradWarm}
          x1="12"
          x2="84"
          y1="14"
          y2="82"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" style={{ stopColor: "var(--color-accent-amber)" }} />
          <stop offset="100%" style={{ stopColor: "var(--color-accent-danger)" }} />
        </linearGradient>
      </defs>

      {variant === "empty-dashboard" && (
        <g>
          <circle cx="38" cy="48" fill={`url(#${gradMain})`} fillOpacity="0.12" r="24" />
          <circle
            cx="38"
            cy="48"
            r="16"
            stroke={`url(#${gradMain})`}
            strokeDasharray="4 4"
            strokeWidth="2"
          />
          <path
            d="M10 48H22"
            stroke="var(--color-text-muted)"
            strokeLinecap="round"
            strokeWidth="2"
          />
          <path
            d="M52 40C63 34 73 30 86 28"
            stroke="var(--color-accent-teal)"
            strokeDasharray="3 4"
            strokeLinecap="round"
            strokeWidth="2"
          />
          <path
            d="M54 48H86"
            stroke="var(--color-accent-violet)"
            strokeDasharray="3 4"
            strokeLinecap="round"
            strokeWidth="2"
          />
          <path
            d="M52 56C63 62 73 66 86 68"
            stroke="var(--color-accent-indigo)"
            strokeDasharray="3 4"
            strokeLinecap="round"
            strokeWidth="2"
          />
          <circle cx="38" cy="48" fill="var(--color-accent-teal)" r="4" />
        </g>
      )}

      {variant === "no-log-rows" && (
        <g>
          <rect
            fill={`url(#${gradMain})`}
            fillOpacity="0.09"
            height="58"
            rx="14"
            stroke={`url(#${gradMain})`}
            strokeWidth="1.75"
            width="68"
            x="14"
            y="19"
          />
          <path
            d="M24 35H58"
            stroke="var(--color-accent-teal)"
            strokeLinecap="round"
            strokeWidth="2.5"
          />
          <path
            d="M24 48H72"
            stroke="var(--color-text-muted)"
            strokeDasharray="4 4"
            strokeLinecap="round"
            strokeWidth="2"
          />
          <path
            d="M24 61H52"
            stroke="var(--color-accent-violet)"
            strokeDasharray="4 4"
            strokeLinecap="round"
            strokeWidth="2"
          />
          <circle cx="69" cy="35" fill="var(--color-accent-teal)" r="3.5" />
        </g>
      )}

      {variant === "offline" && (
        <g>
          <circle
            cx="48"
            cy="48"
            fill={`url(#${gradWarm})`}
            fillOpacity="0.1"
            r="26"
            stroke={`url(#${gradWarm})`}
            strokeDasharray="7 5"
            strokeWidth="2"
          />
          <path
            d="M16 48H31"
            stroke="var(--color-text-muted)"
            strokeLinecap="round"
            strokeWidth="2.5"
          />
          <path
            d="M65 48H80"
            stroke="var(--color-text-muted)"
            strokeDasharray="3 4"
            strokeLinecap="round"
            strokeWidth="2.5"
          />
          <path
            d="M40 40L56 56"
            stroke="var(--color-accent-amber)"
            strokeLinecap="round"
            strokeWidth="2.5"
          />
          <circle cx="48" cy="48" r="8" stroke="var(--color-accent-amber)" strokeWidth="2" />
        </g>
      )}

      {variant === "server-error" && (
        <g>
          <path
            d="M48 16L80 74H16L48 16Z"
            fill={`url(#${gradWarm})`}
            fillOpacity="0.12"
            stroke={`url(#${gradWarm})`}
            strokeLinejoin="round"
            strokeWidth="2.2"
          />
          <path
            d="M48 36V52"
            stroke="var(--color-accent-amber)"
            strokeLinecap="round"
            strokeWidth="2.8"
          />
          <circle cx="48" cy="61" fill="var(--color-accent-danger)" r="2.6" />
        </g>
      )}

      {variant === "unauthorised" && (
        <g>
          <path
            d="M48 16L74 28V49C74 64 62 76 48 82C34 76 22 64 22 49V28L48 16Z"
            fill={`url(#${gradMain})`}
            fillOpacity="0.13"
            stroke={`url(#${gradMain})`}
            strokeLinejoin="round"
            strokeWidth="2.2"
          />
          <rect
            height="20"
            rx="5"
            stroke="var(--color-accent-amber)"
            strokeWidth="2"
            width="24"
            x="36"
            y="43"
          />
          <path
            d="M41 43V37C41 33 44 30 48 30C52 30 55 33 55 37V43"
            stroke="var(--color-accent-amber)"
            strokeWidth="2"
          />
          <circle cx="48" cy="53" fill="var(--color-accent-amber)" r="2.5" />
        </g>
      )}
    </svg>
  );
}
