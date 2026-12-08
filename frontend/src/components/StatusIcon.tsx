export type StatusIconKind = "hit" | "block" | "error" | "success";

export interface StatusIconProps {
  kind: StatusIconKind;
  size?: number;
}

/**
 * Crisp 14px geometric inline icon so hit, block, error, and success states
 * are never conveyed by colour or motion alone.
 */
export function StatusIcon({ kind, size = 13 }: StatusIconProps) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height={size}
      style={{ display: "block", flexShrink: 0 }}
      viewBox="0 0 16 16"
      width={size}
    >
      {kind === "hit" && (
        <path
          d="M9.2 1.8 3.8 8.7h4l-.9 5.5 5.4-7h-4l.9-5.4Z"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="1.5"
        />
      )}
      {kind === "block" && (
        <>
          <path
            d="M8 1.8 13.2 4v4c0 3.1-2.2 5.4-5.2 6.4C5 13.4 2.8 11.1 2.8 8V4L8 1.8Z"
            stroke="currentColor"
            strokeLinejoin="round"
            strokeWidth="1.45"
          />
          <path d="M5.6 8h4.8" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" />
        </>
      )}
      {kind === "error" && (
        <>
          <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.45" />
          <path
            d="m5.8 5.8 4.4 4.4m0-4.4-4.4 4.4"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="1.5"
          />
        </>
      )}
      {kind === "success" && (
        <path
          d="m3.4 8.3 3.1 3.1 6.1-6.5"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.7"
        />
      )}
    </svg>
  );
}
