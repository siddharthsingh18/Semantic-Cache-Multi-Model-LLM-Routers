#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MIN_BODY_CONTRAST = 4.5;

function srgbToLinear(c255) {
  const c = c255 / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(rgba) {
  return (
    0.2126 * srgbToLinear(rgba.r) + 0.7152 * srgbToLinear(rgba.g) + 0.0722 * srgbToLinear(rgba.b)
  );
}

export function parseCssColor(raw) {
  const value = raw.trim();
  if (value.startsWith("#")) {
    const hex = value.slice(1);
    if (hex.length === 3) {
      return {
        r: Number.parseInt(hex[0] + hex[0], 16),
        g: Number.parseInt(hex[1] + hex[1], 16),
        b: Number.parseInt(hex[2] + hex[2], 16),
        a: 1,
      };
    }
    if (hex.length === 6) {
      return {
        r: Number.parseInt(hex.slice(0, 2), 16),
        g: Number.parseInt(hex.slice(2, 4), 16),
        b: Number.parseInt(hex.slice(4, 6), 16),
        a: 1,
      };
    }
  }
  const rgbaMatch =
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(value);
  if (rgbaMatch) {
    return {
      r: Number(rgbaMatch[1]),
      g: Number(rgbaMatch[2]),
      b: Number(rgbaMatch[3]),
      a: rgbaMatch[4] === undefined ? 1 : Number(rgbaMatch[4]),
    };
  }
  throw new Error(`Unsupported color token value: "${raw}"`);
}

function compositeOver(fg, bg) {
  const a = Math.max(0, Math.min(1, fg.a));
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}

export function contrastRatio(fgRaw, bgRaw, baseBgRaw) {
  const base = baseBgRaw ? parseCssColor(baseBgRaw) : { r: 0, g: 0, b: 0, a: 1 };
  const bg = compositeOver(parseCssColor(bgRaw), base);
  const fg = compositeOver(parseCssColor(fgRaw), bg);
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractDeclarations(blockBody) {
  const map = new Map();
  const declRe = /(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g;
  let m;
  while ((m = declRe.exec(blockBody)) !== null) {
    map.set(m[1], m[2].replace(/\s+/g, " ").trim());
  }
  return map;
}

export function parseThemesFromTokensCss(cssText) {
  const rootMatch = /:root\s*\{([\s\S]*?)\n\}/.exec(cssText);
  if (!rootMatch) {
    throw new Error("Could not find base :root block in tokens.css");
  }
  const baseTokens = extractDeclarations(rootMatch[1]);
  const themes = new Map([["calm", new Map(baseTokens)]]);

  const themeRe = /:root\[data-mood-theme="([a-z0-9-]+)"\]\s*\{([\s\S]*?)\n\}/g;
  let tm;
  while ((tm = themeRe.exec(cssText)) !== null) {
    const name = tm[1];
    const overrides = extractDeclarations(tm[2]);
    const merged = new Map(baseTokens);
    for (const [k, v] of overrides.entries()) {
      merged.set(k, v);
    }
    themes.set(name, merged);
  }

  return themes;
}

const REQUIRED_PAIRS = [
  { label: "primary on canvas", fg: "--color-text-primary", bg: "--color-bg-canvas" },
  { label: "primary on fallback", fg: "--color-text-primary", bg: "--color-bg-glass-fallback" },
  { label: "primary on surface", fg: "--color-text-primary", bg: "--color-bg-surface" },
  { label: "primary on subtle well", fg: "--color-text-primary", bg: "--color-bg-surface-subtle" },
  { label: "secondary on canvas", fg: "--color-text-secondary", bg: "--color-bg-canvas" },
  { label: "secondary on surface", fg: "--color-text-secondary", bg: "--color-bg-surface" },
  { label: "muted on canvas", fg: "--color-text-muted", bg: "--color-bg-canvas" },
  { label: "muted on surface", fg: "--color-text-muted", bg: "--color-bg-surface" },
  { label: "muted on subtle well", fg: "--color-text-muted", bg: "--color-bg-surface-subtle" },
  { label: "primary on tooltip", fg: "--color-text-primary", bg: "--color-bg-tooltip" },
  { label: "inverse on active pill", fg: "--color-text-inverse", bg: "--color-bg-pill-active" },
  { label: "primary on drawer", fg: "--color-text-primary", bg: "--color-bg-drawer" },
  { label: "cache badge", fg: "--color-tier-cache", bg: "--color-tier-cache-soft" },
  { label: "small badge", fg: "--color-tier-small", bg: "--color-tier-small-soft" },
  { label: "large badge", fg: "--color-tier-large", bg: "--color-tier-large-soft" },
  { label: "success badge", fg: "--color-status-success", bg: "--color-status-success-soft" },
  { label: "warning badge", fg: "--color-status-warning", bg: "--color-status-warning-soft" },
  { label: "danger badge", fg: "--color-status-danger", bg: "--color-status-danger-soft" },
];

export function verifyThemesContrast(
  cssText,
  requiredThemes = ["calm", "hit-streak", "alert", "dawn"],
) {
  const themes = parseThemesFromTokensCss(cssText);
  const results = [];
  const failures = [];

  for (const themeName of requiredThemes) {
    const tokens = themes.get(themeName);
    if (!tokens) {
      failures.push({
        theme: themeName,
        pair: "theme definition",
        ratio: 0,
        min: MIN_BODY_CONTRAST,
      });
      continue;
    }
    const canvas = tokens.get("--color-bg-canvas");
    for (const pair of REQUIRED_PAIRS) {
      const fg = tokens.get(pair.fg);
      const bg = tokens.get(pair.bg);
      if (!fg || !bg || !canvas) {
        failures.push({ theme: themeName, pair: pair.label, ratio: 0, min: MIN_BODY_CONTRAST });
        continue;
      }
      const ratio = contrastRatio(fg, bg, canvas);
      results.push({ theme: themeName, pair: pair.label, ratio: Number(ratio.toFixed(2)) });
      if (ratio < MIN_BODY_CONTRAST) {
        failures.push({
          theme: themeName,
          pair: pair.label,
          ratio: Number(ratio.toFixed(2)),
          min: MIN_BODY_CONTRAST,
        });
      }
    }
  }

  return { results, failures };
}

function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const tokensPath = path.resolve(here, "../src/styles/tokens.css");
  const cssText = fs.readFileSync(tokensPath, "utf-8");
  const { results, failures } = verifyThemesContrast(cssText);

  const byTheme = new Map();
  for (const row of results) {
    const prevMin = byTheme.get(row.theme) ?? Infinity;
    if (row.ratio < prevMin) {
      byTheme.set(row.theme, row.ratio);
    }
  }

  console.log(
    `[contrast-check] Verified ${String(results.length)} pairs across ${String(byTheme.size)} themes (min ratio per theme: ${[...byTheme.entries()].map(([t, r]) => `${t}=${String(r)}:1`).join(", ")})`,
  );

  if (failures.length > 0) {
    console.error("[contrast-check] FAILED WCAG 4.5:1 body text contrast requirements:");
    for (const f of failures) {
      console.error(`  - ${f.theme} / ${f.pair}: ${String(f.ratio)}:1 < ${String(f.min)}:1`);
    }
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
