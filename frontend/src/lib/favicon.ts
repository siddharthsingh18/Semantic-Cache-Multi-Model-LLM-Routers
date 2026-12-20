export type TabGatewayState = "live" | "offline" | "alert";

export interface TabStatusOptions {
  pathname: string;
  state: TabGatewayState;
}

let lastAppliedIconHref: string | null = null;

export function getRouteTitle(pathname: string): string {
  if (pathname === "/") return "Overview";
  if (pathname === "/ask") return "Ask";
  if (pathname === "/log") return "Log";
  if (pathname === "/review") return "Review";
  if (pathname === "/analytics") return "Analytics";
  if (pathname === "/settings") return "Settings";
  if (pathname === "/design") return "Design";
  return "Route not found";
}

export function formatTabTitle({ pathname, state }: TabStatusOptions): string {
  const routeTitle = getRouteTitle(pathname);
  if (state === "offline") return `[Offline] ${routeTitle} · Oriel`;
  if (state === "alert") return `[Alert] ${routeTitle} · Oriel`;
  return `${routeTitle} · Oriel`;
}

export function buildFaviconSvg(state: TabGatewayState): string {
  const palette =
    state === "offline"
      ? {
          bg: "#0c0b12",
          dot: "#fb7185",
          ringA: "#948fa8",
          ringB: "#6e6882",
          cache: "#948fa8",
          small: "#6e6882",
          large: "#534e66",
          core: "#fb7185",
        }
      : state === "alert"
        ? {
            bg: "#14070e",
            dot: "#fbbf24",
            ringA: "#fbbf24",
            ringB: "#fb7185",
            cache: "#2dd4bf",
            small: "#fbbf24",
            large: "#fb7185",
            core: "#fbbf24",
          }
        : {
            bg: "#07050f",
            dot: "#2dd4bf",
            ringA: "#2dd4bf",
            ringB: "#c15cff",
            cache: "#2dd4bf",
            small: "#7c5cff",
            large: "#5b6cff",
            core: "#2dd4bf",
          };

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none">`,
    `<rect width="48" height="48" rx="12" fill="${palette.bg}"/>`,
    `<defs>`,
    `<linearGradient id="r" x1="6" y1="6" x2="42" y2="42" gradientUnits="userSpaceOnUse">`,
    `<stop offset="0%" stop-color="${palette.ringA}"/>`,
    `<stop offset="100%" stop-color="${palette.ringB}"/>`,
    `</linearGradient>`,
    `</defs>`,
    `<path d="M 28.5 7.2 A 17.5 17.5 0 1 0 28.5 40.8" stroke="url(#r)" stroke-width="3.2" stroke-linecap="round"/>`,
    `<path d="M 19 10.5 L 19 37.5" stroke="url(#r)" stroke-opacity="0.88" stroke-width="2.8" stroke-linecap="round"/>`,
    `<path d="M 5 24 L 19 24" stroke="url(#r)" stroke-width="3.2" stroke-linecap="round"/>`,
    `<path d="M 19 24 C 26 24, 29 12.5, 41.5 12.5" stroke="${palette.cache}" stroke-width="3.2" stroke-linecap="round"/>`,
    `<path d="M 19 24 L 42.5 24" stroke="${palette.small}" stroke-width="3.2" stroke-linecap="round"/>`,
    `<path d="M 19 24 C 26 24, 29 35.5, 41.5 35.5" stroke="${palette.large}" stroke-width="3.2" stroke-linecap="round"/>`,
    `<circle cx="19" cy="24" r="3.2" fill="${palette.core}"/>`,
    `<circle cx="39" cy="9" r="4.2" fill="${palette.dot}" stroke="${palette.bg}" stroke-width="1.6"/>`,
    `</svg>`,
  ].join("");
}

export function syncDocumentTabStatus(options: TabStatusOptions): void {
  if (typeof document === "undefined") return;
  const nextTitle = formatTabTitle(options);
  if (document.title !== nextTitle) {
    document.title = nextTitle;
  }

  const href = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildFaviconSvg(options.state))}`;
  if (href === lastAppliedIconHref) return;
  lastAppliedIconHref = href;

  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]');
  if (!link && document.head) {
    link = document.createElement("link");
    link.rel = "icon";
    link.type = "image/svg+xml";
    document.head.appendChild(link);
  }
  if (link && link.getAttribute("href") !== href) {
    link.setAttribute("href", href);
  }
}

export function resetFaviconCacheForTest(): void {
  lastAppliedIconHref = null;
}
