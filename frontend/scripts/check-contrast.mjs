import fs from "node:fs";
import path from "node:path";

/**
 * Verifies every mood theme in src/styles/tokens.css satisfies WCAG 2.1 AA
 * (>= 4.5:1) body contrast across base surface, surface-raised, and translucent
 * glass composited over the brightest aurora background point.
 */

const tokensPath = path.resolve(process.cwd(), "src/styles/tokens.css");
const css = fs.readFileSync(tokensPath, "utf8");

function parseBlockVars(selectorRegex) {
  const match = css.match(selectorRegex);
  if (!match) return {};
  const body = match[1];
  const vars = {};
  for (const line of body.split("\n")) {
    const m = line.match(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/i);
    if (m) {
      vars[m[1]] = m[2].trim();
    }
  }
  return vars;
}

function parseColor(raw) {
  const val = raw.trim();
  if (val.startsWith("#")) {
    const hex = val.slice(1);
    const full =
      hex.length === 3
        ? hex
            .split("")
            .map((c) => c + c)
            .join("")
        : hex;
    return [
      Number.parseInt(full.slice(0, 2), 16),
      Number.parseInt(full.slice(2, 4), 16),
      Number.parseInt(full.slice(4, 6), 16),
      1,
    ];
  }
  const rgba = val.match(
    /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/i,
  );
  if (rgba) {
    return [
      Number(rgba[1]),
      Number(rgba[2]),
      Number(rgba[3]),
      rgba[4] !== undefined ? Number(rgba[4]) : 1,
    ];
  }
  throw new Error(`Unsupported color token value: ${raw}`);
}

function compositeOver(fg, bg) {
  const a = fg[3];
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
}

function mixRgb(a, b, t) {
  return [a[0] * (1 - t) + b[0] * t, a[1] * (1 - t) + b[1] * t, a[2] * (1 - t) + b[2] * t, 1];
}

function luminance(rgb) {
  const [r, g, b] = rgb.slice(0, 3).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(c1, c2) {
  const l1 = luminance(c1);
  const l2 = luminance(c2);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

const calmVars = parseBlockVars(/:root\s*\{([\s\S]*?)\n\}/);
const themeDefs = [
  { name: "calm", vars: calmVars },
  {
    name: "hit-streak",
    vars: { ...calmVars, ...parseBlockVars(/:root\[data-theme="hit-streak"\]\s*\{([\s\S]*?)\n\}/) },
  },
  {
    name: "alert",
    vars: { ...calmVars, ...parseBlockVars(/:root\[data-theme="alert"\]\s*\{([\s\S]*?)\n\}/) },
  },
  {
    name: "dawn",
    vars: { ...calmVars, ...parseBlockVars(/:root\[data-theme="dawn"\]\s*\{([\s\S]*?)\n\}/) },
  },
];

let failures = 0;

for (const theme of themeDefs) {
  const v = theme.vars;
  const base = parseColor(v["--color-bg-base"]);
  const surface = parseColor(v["--color-bg-surface"]);
  const glass = parseColor(v["--color-bg-glass"]);
  const violet = parseColor(v["--color-accent-violet"]);
  const magenta = parseColor(v["--color-accent-magenta"]);
  const teal = parseColor(v["--color-accent-teal"]);

  // Brightest aurora ribbon peak from auroraShader weights
  let brightestAurora = mixRgb(base, violet, 0.24);
  brightestAurora = mixRgb(brightestAurora, magenta, 0.17);
  brightestAurora = mixRgb(brightestAurora, teal, 0.13);

  const glassOverBase = compositeOver(glass, base);
  const glassOverBrightAurora = compositeOver(glass, brightestAurora);

  const checks = [
    ["primary on surface", parseColor(v["--color-text-primary"]), surface, 4.5],
    ["muted on surface", parseColor(v["--color-text-muted"]), surface, 4.5],
    ["subtle on surface", parseColor(v["--color-text-subtle"]), surface, 4.5],
    ["primary on glass/base", parseColor(v["--color-text-primary"]), glassOverBase, 4.5],
    ["muted on glass/base", parseColor(v["--color-text-muted"]), glassOverBase, 4.5],
    [
      "primary on glass/bright-aurora",
      parseColor(v["--color-text-primary"]),
      glassOverBrightAurora,
      4.5,
    ],
    [
      "muted on glass/bright-aurora",
      parseColor(v["--color-text-muted"]),
      glassOverBrightAurora,
      4.5,
    ],
    [
      "subtle on glass/bright-aurora",
      parseColor(v["--color-text-subtle"]),
      glassOverBrightAurora,
      4.5,
    ],
    [
      "pill inverse on pill-bg",
      parseColor(v["--color-text-inverse"]),
      parseColor(v["--color-pill-bg"]),
      4.5,
    ],
  ];

  for (const [label, fg, bg, minRatio] of checks) {
    const ratio = contrastRatio(fg, bg);
    const status = ratio >= minRatio ? "PASS" : "FAIL";
    if (ratio < minRatio) failures += 1;
    console.log(`[${theme.name}] ${label}: ${ratio.toFixed(2)}:1 (min ${minRatio}:1) ${status}`);
  }
}

if (failures > 0) {
  console.error(`\nContrast check FAILED: ${failures} pair(s) below 4.5:1.`);
  process.exit(1);
}
console.log("\nAll 4 themes pass >= 4.5:1 body text contrast over brightest aurora + glass.");
