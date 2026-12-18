import { afterEach, describe, expect, it } from "vitest";
import {
  buildFaviconSvg,
  formatTabTitle,
  resetFaviconCacheForTest,
  syncDocumentTabStatus,
} from "./favicon";

describe("favicon & tab status", () => {
  afterEach(() => {
    resetFaviconCacheForTest();
    document.head.innerHTML = "";
    document.title = "";
  });

  it("formats route titles across live, offline, and alert states", () => {
    expect(formatTabTitle({ pathname: "/", state: "live" })).toBe("Overview · Oriel");
    expect(formatTabTitle({ pathname: "/log", state: "offline" })).toBe("[Offline] Log · Oriel");
    expect(formatTabTitle({ pathname: "/ask", state: "alert" })).toBe("[Alert] Ask · Oriel");
    expect(formatTabTitle({ pathname: "/missing", state: "live" })).toBe("Route not found · Oriel");
  });

  it("renders distinct inline SVG favicons and updates link[rel=icon]", () => {
    const liveSvg = buildFaviconSvg("live");
    const offlineSvg = buildFaviconSvg("offline");
    const alertSvg = buildFaviconSvg("alert");

    expect(liveSvg).toContain("#2dd4bf");
    expect(offlineSvg).toContain("#fb7185");
    expect(alertSvg).toContain("#fbbf24");

    syncDocumentTabStatus({ pathname: "/log", state: "alert" });
    expect(document.title).toBe("[Alert] Log · Oriel");

    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]');
    expect(icon).not.toBeNull();
    expect(decodeURIComponent(icon?.getAttribute("href") ?? "")).toContain("#fbbf24");
  });
});
