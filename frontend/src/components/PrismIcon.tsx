import styles from "./PrismIcon.module.css";

export type PrismIconName =
  | "overview"
  | "ask"
  | "log"
  | "settings"
  | "cache"
  | "tiers"
  | "guard"
  | "router"
  | "model"
  | "success"
  | "error"
  | "copy"
  | "export"
  | "filter"
  | "search"
  | "info"
  | "close"
  | "thumbsUp"
  | "thumbsDown"
  | "back"
  | "chevronUp"
  | "chevronDown"
  | "plus";

export interface PrismIconProps {
  name: PrismIconName;
  size?: number;
  label?: string;
  interactive?: boolean;
  className?: string;
}

export const ALL_PRISM_ICONS: readonly PrismIconName[] = [
  "overview",
  "ask",
  "log",
  "settings",
  "cache",
  "tiers",
  "guard",
  "router",
  "model",
  "success",
  "error",
  "copy",
  "export",
  "filter",
  "search",
  "info",
  "close",
  "thumbsUp",
  "thumbsDown",
  "back",
  "chevronUp",
  "chevronDown",
  "plus",
];

function renderPrismGlyph(name: PrismIconName) {
  switch (name) {
    case "overview":
      return (
        <>
          <polygon points="12,3 20.5,12 12,21 3.5,12" />
          <path d="M12 8V16M8 12H16" />
        </>
      );
    case "ask":
      return (
        <>
          <path d="M12 3L14.6 9.4L21 12L14.6 14.6L12 21L9.4 14.6L3 12L9.4 9.4Z" />
        </>
      );
    case "log":
      return (
        <>
          <path d="M5 7H19M5 12H16M5 17H13" />
          <polygon points="17.5,15.5 20,17 17.5,18.5" />
        </>
      );
    case "settings":
      return (
        <>
          <polygon points="12,3 18.4,5.6 21,12 18.4,18.4 12,21 5.6,18.4 3,12 5.6,5.6" />
          <polygon points="12,8.5 15.5,12 12,15.5 8.5,12" />
        </>
      );
    case "cache":
      return (
        <>
          <polygon points="12,3 19.8,7.5 19.8,16.5 12,21 4.2,16.5 4.2,7.5" />
          <path d="M8.5 12.2L11 14.7L15.8 9.6" />
        </>
      );
    case "tiers":
      return (
        <>
          <path d="M3 12H8.5" />
          <polygon points="12,7 16,12 12,17 8.5,12" />
          <path d="M16 12H21M14.5 9.5L20 5.5M14.5 14.5L20 18.5" />
        </>
      );
    case "guard":
      return (
        <>
          <path d="M12 3L19.5 6V11.8C19.5 16.4 16.2 19.4 12 21C7.8 19.4 4.5 16.4 4.5 11.8V6L12 3Z" />
          <path d="M12 8.5V12.5M12 15.5H12.01" />
        </>
      );
    case "router":
      return (
        <>
          <path d="M3 12H9.5" />
          <polygon points="12,9 15,12 12,15 9.5,12" />
          <path d="M14.5 10.5L19.5 6M19.5 6H16M19.5 6V9.5M14.5 13.5L19.5 18M19.5 18H16M19.5 18V14.5" />
        </>
      );
    case "model":
      return (
        <>
          <polygon points="12,4 20,8.5 20,15.5 12,20 4,15.5 4,8.5" />
          <path d="M4 8.5L12 13L20 8.5M12 13V20" />
        </>
      );
    case "success":
      return (
        <>
          <polygon points="12,3 18.4,5.6 21,12 18.4,18.4 12,21 5.6,18.4 3,12 5.6,5.6" />
          <path d="M8.5 12.2L11 14.7L15.8 9.6" />
        </>
      );
    case "error":
      return (
        <>
          <polygon points="8.3,3.5 15.7,3.5 20.5,8.3 20.5,15.7 15.7,20.5 8.3,20.5 3.5,15.7 3.5,8.3" />
          <path d="M9 9L15 15M15 9L9 15" />
        </>
      );
    case "copy":
      return (
        <>
          <polygon points="9,9 19,9 19,19 9,19" />
          <path d="M5 15V5H15" />
        </>
      );
    case "export":
      return (
        <>
          <path d="M4.5 14.5V19H19.5V14.5" />
          <path d="M12 14.5V4.5M7.5 9L12 4.5L16.5 9" />
        </>
      );
    case "filter":
      return <polygon points="4,5 20,5 14,12.5 14,19 10,17 10,12.5" />;
    case "search":
      return (
        <>
          <polygon points="10.5,4 15.1,5.9 17,10.5 15.1,15.1 10.5,17 5.9,15.1 4,10.5 5.9,5.9" />
          <path d="M15.2 15.2L20 20" />
        </>
      );
    case "info":
      return (
        <>
          <polygon points="12,3 18.4,5.6 21,12 18.4,18.4 12,21 5.6,18.4 3,12 5.6,5.6" />
          <path d="M12 11.5V16.5M12 8H12.01" />
        </>
      );
    case "close":
      return <path d="M6 6L18 18M18 6L6 18" />;
    case "thumbsUp":
      return (
        <>
          <path d="M12 19V6.5M6.5 11.5L12 5.5L17.5 11.5" />
        </>
      );
    case "thumbsDown":
      return (
        <>
          <path d="M12 5V17.5M6.5 12.5L12 18.5L17.5 12.5" />
        </>
      );
    case "back":
      return <path d="M19 12H5.5M11 6.5L5.5 12L11 17.5" />;
    case "chevronUp":
      return <path d="M6.5 14.5L12 9L17.5 14.5" />;
    case "chevronDown":
      return <path d="M6.5 9.5L12 15L17.5 9.5" />;
    case "plus":
      return <path d="M12 5V19M5 12H19" />;
  }
}

/**
 * Unified Oriel prism icon family drawn on a 24 px faceted grid with single
 * stroke weight (1.75) and rounded joins using currentColor.
 */
export function PrismIcon({
  name,
  size = 18,
  label,
  interactive = false,
  className,
}: PrismIconProps) {
  const classes = [styles.icon, interactive ? styles.interactive : "", className ?? ""]
    .filter(Boolean)
    .join(" ");

  return (
    <svg
      aria-hidden={label ? undefined : "true"}
      aria-label={label}
      className={classes}
      fill="none"
      height={size}
      role={label ? "img" : undefined}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.75}
      viewBox="0 0 24 24"
      width={size}
    >
      {label && <title>{label}</title>}
      {renderPrismGlyph(name)}
    </svg>
  );
}
