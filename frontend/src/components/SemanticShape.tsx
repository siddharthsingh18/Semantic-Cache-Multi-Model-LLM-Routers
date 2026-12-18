export type SemanticKind = "cache" | "small" | "large" | "guard" | "danger" | "baseline";

export interface SemanticShapeProps {
  kind: SemanticKind;
  size?: number;
  className?: string;
}

/**
 * Invariant geometric shape paired with semantic tier/status color so meaning
 * remains distinguishable under every form of color-vision deficiency.
 */
export function SemanticShape({ kind, size = 12, className }: SemanticShapeProps) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height={size}
      style={{ flexShrink: 0 }}
      viewBox="0 0 12 12"
      width={size}
    >
      {kind === "cache" && (
        <path
          d="M2.2 6.2L4.8 8.8L9.8 3.4"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.75"
        />
      )}
      {kind === "small" && <circle cx="6" cy="6" r="3.6" stroke="currentColor" strokeWidth="1.9" />}
      {kind === "large" && (
        <rect fill="currentColor" height="7.2" rx="1.5" width="7.2" x="2.4" y="2.4" />
      )}
      {kind === "guard" && (
        <path
          d="M6 1.5L10.2 3.2V6C10.2 8.4 8.3 9.9 6 10.7C3.7 9.9 1.8 8.4 1.8 6V3.2L6 1.5Z"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="1.45"
        />
      )}
      {kind === "danger" && (
        <>
          <circle cx="6" cy="6" r="4.6" stroke="currentColor" strokeWidth="1.4" />
          <path
            d="M4.2 4.2L7.8 7.8M7.8 4.2L4.2 7.8"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="1.45"
          />
        </>
      )}
      {kind === "baseline" && (
        <line
          stroke="currentColor"
          strokeDasharray="2.2 2"
          strokeLinecap="round"
          strokeWidth="2"
          x1="1.5"
          x2="10.5"
          y1="6"
          y2="6"
        />
      )}
    </svg>
  );
}
