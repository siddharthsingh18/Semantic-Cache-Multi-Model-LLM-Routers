import styles from "./Charts.module.css";

export type ChartEmptyVariant = "line" | "donut" | "histogram" | "flow" | "strip";

export interface ChartEmptyGuideProps {
  variant: ChartEmptyVariant;
  subTitle: string;
  description: string;
}

/**
 * Faint architectural wireframe placeholder for charts awaiting live traffic,
 * pairing a concise "No data yet" heading with the specific metric summary.
 */
export function ChartEmptyGuide({ variant, subTitle, description }: ChartEmptyGuideProps) {
  return (
    <div className={styles.emptyGuide} data-testid={`chart-empty-${variant}`}>
      <svg aria-hidden="true" className={styles.emptyGuideSvg} viewBox="0 0 360 120">
        {variant === "line" && (
          <g fill="none" stroke="currentColor" strokeDasharray="4 4" strokeWidth="1.5">
            <line opacity="0.28" x1="24" x2="336" y1="98" y2="98" />
            <line opacity="0.2" x1="24" x2="336" y1="54" y2="54" />
            <path d="M 24 96 L 120 72 L 220 44 L 336 22" opacity="0.55" />
            <path d="M 24 96 L 120 88 L 220 80 L 336 74" opacity="0.85" strokeDasharray="none" />
          </g>
        )}
        {variant === "donut" && (
          <g fill="none" stroke="currentColor" strokeDasharray="4 4" strokeWidth="1.5">
            <circle cx="180" cy="60" opacity="0.55" r="40" strokeWidth="12" />
            <line opacity="0.35" x1="180" x2="180" y1="14" y2="26" />
            <line opacity="0.35" x1="215" x2="225" y1="80" y2="86" />
          </g>
        )}
        {variant === "histogram" && (
          <g fill="none" stroke="currentColor" strokeDasharray="3 3" strokeWidth="1.3">
            <line opacity="0.28" x1="24" x2="336" y1="98" y2="98" />
            {[28, 62, 86, 68, 42, 30, 18, 12].map((h, i) => (
              <rect height={h} key={i} opacity="0.5" rx="3" width="26" x={34 + i * 38} y={98 - h} />
            ))}
          </g>
        )}
        {variant === "flow" && (
          <g fill="none" stroke="currentColor" strokeDasharray="4 4" strokeWidth="1.5">
            <line opacity="0.45" x1="36" x2="152" y1="60" y2="60" />
            <circle cx="164" cy="60" opacity="0.65" r="14" />
            <path d="M 178 60 Q 246 28 320 28" opacity="0.5" />
            <path d="M 178 60 L 320 60" opacity="0.5" />
            <path d="M 178 60 Q 246 92 320 92" opacity="0.5" />
          </g>
        )}
        {variant === "strip" && (
          <g fill="none" stroke="currentColor" strokeDasharray="3 3" strokeWidth="1.3">
            {Array.from({ length: 12 }, (_, idx) => (
              <rect
                height="20"
                key={idx}
                opacity="0.55"
                rx="6"
                width="20"
                x={28 + idx * 26}
                y="50"
              />
            ))}
          </g>
        )}
      </svg>
      <div className={styles.emptyGuideCopy}>
        <span className={styles.emptyGuideStatus}>No data yet</span>
        <h3 className={styles.emptyGuideTitle}>{subTitle}</h3>
        <p className={styles.emptyGuideDesc}>{description}</p>
      </div>
    </div>
  );
}
