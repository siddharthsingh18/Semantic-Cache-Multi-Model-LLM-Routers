import type { HonestyBadge } from "../../features/analytics/selectors";
import type { BadgeTone } from "../Badge";
import type { SemanticKind } from "../SemanticShape";

export type ChartTone = "teal" | "violet" | "indigo" | "amber" | "rose" | "neutral";

export function toneColorVar(tone: ChartTone): string {
  switch (tone) {
    case "teal":
      return "var(--color-tier-cache)";
    case "violet":
      return "var(--color-tier-small)";
    case "indigo":
      return "var(--color-tier-large)";
    case "amber":
      return "var(--color-status-guard)";
    case "rose":
      return "var(--color-status-danger)";
    case "neutral":
    default:
      return "var(--color-text-muted)";
  }
}

export function toneSemanticKind(tone: ChartTone): SemanticKind {
  switch (tone) {
    case "teal":
      return "cache";
    case "violet":
      return "small";
    case "indigo":
      return "large";
    case "amber":
      return "guard";
    case "rose":
      return "danger";
    case "neutral":
    default:
      return "baseline";
  }
}

export function badgeToneForHonesty(badge: HonestyBadge): BadgeTone {
  switch (badge) {
    case "Simulated":
      return "warning";
    case "Measured (public data)":
      return "small";
    case "Measured (live)":
      return "cache";
    case "Experimental":
    default:
      return "neutral";
  }
}

export function computeNiceTicks(rawMin: number, rawMax: number, targetCount = 5): number[] {
  const min = Number.isFinite(rawMin) ? rawMin : 0;
  const max = Number.isFinite(rawMax) && rawMax > min ? rawMax : min + 1;
  const range = max - min;
  const roughStep = range / Math.max(2, targetCount - 1);
  const mag = 10 ** Math.floor(Math.log10(roughStep));
  const norm = roughStep / mag;
  const stepFactor = norm <= 1.5 ? 1 : norm <= 3 ? 2 : norm <= 7 ? 5 : 10;
  const step = stepFactor * mag;
  const niceStart = Math.floor(min / step) * step;
  const niceEnd = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = niceStart; v <= niceEnd + step * 0.25; v += step) {
    ticks.push(Number(v.toFixed(6)));
    if (ticks.length >= 12) break;
  }
  return ticks;
}

export function csvEscape(value: string | number | boolean | null | undefined): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvContent(
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>,
): string {
  const lines = [headers.map((h) => csvEscape(h)).join(",")];
  for (const row of rows) {
    lines.push(row.map((cell) => csvEscape(cell)).join(","));
  }
  return `${lines.join("\n")}\n`;
}

export function triggerDownload(filename: string, mimeType: string, content: string | Blob): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = typeof URL.createObjectURL === "function" ? URL.createObjectURL(blob) : "";
  if (!url) return;
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 500);
}

export async function exportSvgElementToPng(
  svg: SVGSVGElement,
  filename: string,
): Promise<boolean> {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  const rect = svg.getBoundingClientRect();
  const vb = svg.viewBox?.baseVal;
  const w = Math.max(320, Math.round(vb?.width || rect.width || 640));
  const h = Math.max(200, Math.round(vb?.height || rect.height || 320));
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(w));
  clone.setAttribute("height", String(h));

  // Inline root CSS custom properties so external Canvas image decoders render exact theme tokens.
  const cs = window.getComputedStyle(document.documentElement);
  let serialized = new XMLSerializer().serializeToString(clone);
  serialized = serialized.replace(/var\((--[a-zA-Z0-9-]+)\)/g, (_m, name: string) => {
    const val = cs.getPropertyValue(name).trim();
    return val || "#c4bddb";
  });

  if (typeof URL.createObjectURL !== "function") return false;
  const svgBlob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
  const svgUrl = URL.createObjectURL(svgBlob);
  try {
    const img = new Image();
    const loaded = await new Promise<boolean>((resolve) => {
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = svgUrl;
    });
    if (!loaded) return false;
    const canvas = document.createElement("canvas");
    canvas.width = w * 2;
    canvas.height = h * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    const bg = cs.getPropertyValue("--color-bg-surface").trim() || "#120c26";
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(2, 2);
    ctx.drawImage(img, 0, 0, w, h);
    const pngBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), "image/png");
    });
    if (!pngBlob) return false;
    triggerDownload(filename, "image/png", pngBlob);
    return true;
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}
