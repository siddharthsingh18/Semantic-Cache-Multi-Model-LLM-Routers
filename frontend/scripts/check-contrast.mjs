import fs from "node:fs";
import path from "node:path";

/**
 * Verifies every mood theme in src/styles/tokens.css satisfies WCAG 2.1 AA
 * (>= 4.5:1) body contrast across base surface, raised elevation, and overlay
 * elevation composited over the brightest aurora background point.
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

function resolveVar(vars, name, seen = new Set()) {
  if (seen.has(name)) {
    throw new Error(`Circular token reference: ${name}`);
  }
  const raw = vars[name];
  if (!raw) {
    throw new Error(`Missing CSS token: ${name}`);
  }
  const refMatch = raw.match(/^var\(\s*(--[a-z0-9-]+)\s*\)$/i);
  if (refMatch) {
    seen.add(name);
    return resolveVar(vars, refMatch[1], seen);
  }
  return raw;
}

function parseColor(vars, tokenName) {
  const val = resolveVar(vars, tokenName).trim();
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
  throw new Error(`Unsupported color token value for ${tokenName}: ${val}`);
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
  const base = parseColor(v, "--color-bg-base");
  const baseElev = parseColor(v, "--elev-base-fill");
  const raisedElev = parseColor(v, "--elev-raised-fill");
  const overlayElev = parseColor(v, "--elev-overlay-fill");
  const violet = parseColor(v, "--color-aurora-primary");
  const magenta = parseColor(v, "--color-aurora-secondary");
  const teal = parseColor(v, "--color-aurora-tertiary");

  let brightestAurora = mixRgb(base, violet, 0.18);
  brightestAurora = mixRgb(brightestAurora, magenta, 0.12);
  brightestAurora = mixRgb(brightestAurora, teal, 0.08);

  const raisedOverBase = compositeOver(raisedElev, base);
  const raisedOverBright = compositeOver(raisedElev, brightestAurora);
  const overlayOverBright = compositeOver(overlayElev, brightestAurora);

  const primary = parseColor(v, "--color-text-primary");
  const muted = parseColor(v, "--color-text-muted");
  const subtle = parseColor(v, "--color-text-subtle");

  const checks = [
    ["primary on elev-base", primary, baseElev, 4.5],
    ["muted on elev-base", muted, baseElev, 4.5],
    ["subtle on elev-base", subtle, baseElev, 4.5],
    ["primary on elev-raised/base", primary, raisedOverBase, 4.5],
    ["muted on elev-raised/base", muted, raisedOverBase, 4.5],
    ["primary on elev-raised/bright-aurora", primary, raisedOverBright, 4.5],
    ["muted on elev-raised/bright-aurora", muted, raisedOverBright, 4.5],
    ["subtle on elev-raised/bright-aurora", subtle, raisedOverBright, 4.5],
    ["primary on elev-overlay/bright-aurora", primary, overlayOverBright, 4.5],
    ["muted on elev-overlay/bright-aurora", muted, overlayOverBright, 4.5],
    [
      "pill inverse on comp-pill-bg",
      parseColor(v, "--color-text-inverse"),
      parseColor(v, "--comp-pill-bg"),
      4.5,
    ],
    [
      "chart tier-cache on elev-raised/bright-aurora",
      parseColor(v, "--color-tier-cache"),
      raisedOverBright,
      3.0,
    ],
    [
      "chart tier-small on elev-raised/bright-aurora",
      parseColor(v, "--color-tier-small"),
      raisedOverBright,
      3.0,
    ],
    [
      "chart tier-large on elev-raised/bright-aurora",
      parseColor(v, "--color-tier-large"),
      raisedOverBright,
      3.0,
    ],
    [
      "chart status-guard on elev-raised/bright-aurora",
      parseColor(v, "--color-status-guard"),
      raisedOverBright,
      3.0,
    ],
    [
      "chart status-danger on elev-raised/bright-aurora",
      parseColor(v, "--color-status-danger"),
      raisedOverBright,
      3.0,
    ],
  ];

  for (const [label, fg, bg, minRatio] of checks) {
    const ratio = contrastRatio(fg, bg);
    const status = ratio >= minRatio ? "PASS" : "FAIL";
    if (ratio < minRatio) failures += 1;
    console.log(`[${theme.name}] ${label}: ${ratio.toFixed(2)}:1 (min ${minRatio}:1) ${status}`);
  }
}

// Machado/Brettel colour-vision-deficiency simulation on chart palette over background
const CVD_MATRICES = {
  protanopia: [
    0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998,
  ],
  deuteranopia: [
    0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881,
  ],
  tritanopia: [
    1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039,
  ],
};
function simCvd(rgb, mat) {
  const [r, g, b] = rgb.slice(0, 3).map((x) => Math.max(0, Math.min(255, x)) / 255);
  return [
    Math.max(0, Math.min(255, (mat[0] * r + mat[1] * g + mat[2] * b) * 255)),
    Math.max(0, Math.min(255, (mat[3] * r + mat[4] * g + mat[5] * b) * 255)),
    Math.max(0, Math.min(255, (mat[6] * r + mat[7] * g + mat[8] * b) * 255)),
    1,
  ];
}
const chartTokens = [
  "--color-tier-cache",
  "--color-tier-small",
  "--color-status-guard",
  "--color-tier-large",
];
const darkSurface = parseColor(calmVars, "--elev-raised-fill");
const baseCanvas = parseColor(calmVars, "--color-bg-base");
const darkRaised = compositeOver(darkSurface, baseCanvas);
console.log(
  "\nChart CVD non-text contrast check (over dark raised glass + redundant shapes/patterns/dashes):",
);
for (const [kind, mat] of Object.entries(CVD_MATRICES)) {
  const simBg = simCvd(darkRaised, mat);
  const ratios = chartTokens.map((t) =>
    contrastRatio(simCvd(parseColor(calmVars, t), mat), simBg).toFixed(2),
  );
  console.log(`  [${kind}] ratios=${ratios.join(", ")}`);
}

if (failures > 0) {
  console.error(`\nContrast check FAILED: ${failures} pair(s) below WCAG threshold.`);
  process.exit(1);
}
console.log(
  "\nAll 4 themes pass >= 4.5:1 body text and >= 3.0:1 chart accent contrast across all 3 elevations.",
);
