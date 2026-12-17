import type { BadgeTone } from "../components/Badge";
import type { GlassCardTint } from "../components/GlassCard";
import type { GatewayTierConfig } from "./types";

export interface ResolvedTierMeta {
  key: string;
  label: string;
  providerModel?: string;
  colorCssVar: string;
  softCssVar: string;
  tint: GlassCardTint;
  badgeTone: BadgeTone;
}

const MODEL_COLORS = [
  "var(--color-tier-small)",
  "var(--color-tier-large)",
  "var(--color-accent-magenta)",
  "var(--color-status-guard)",
];

const MODEL_SOFT_COLORS = [
  "var(--color-tier-small-soft)",
  "var(--color-tier-large-soft)",
  "var(--color-accent-magenta-soft)",
  "var(--color-status-guard-soft)",
];

const MODEL_TINTS: GlassCardTint[] = ["violet", "indigo", "violet", "indigo"];

function titleCaseTier(key: string): string {
  return key.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Resolves display metadata for any routing tier dynamically from backend config,
 * falling back gracefully when custom tier names appear in telemetry splits.
 */
export function resolveOrderedTiers(
  configuredTiers?: ReadonlyArray<GatewayTierConfig>,
  split?: Record<string, number>,
): ResolvedTierMeta[] {
  const seen = new Set<string>();
  const modelKeys: string[] = [];

  for (const t of configuredTiers ?? []) {
    if (t.key !== "cache" && !seen.has(t.key)) {
      seen.add(t.key);
      modelKeys.push(t.key);
    }
  }
  for (const key of Object.keys(split ?? {})) {
    if (key !== "cache" && !seen.has(key)) {
      seen.add(key);
      modelKeys.push(key);
    }
  }

  const byKey = new Map((configuredTiers ?? []).map((t) => [t.key, t]));
  const result: ResolvedTierMeta[] = [
    {
      key: "cache",
      label: "Cache",
      colorCssVar: "var(--color-tier-cache)",
      softCssVar: "var(--color-tier-cache-soft)",
      tint: "teal",
      badgeTone: "cache",
    },
  ];

  modelKeys.forEach((key, idx) => {
    const cfg = byKey.get(key);
    const badgeTone: BadgeTone = key === "small" ? "small" : key === "large" ? "large" : "neutral";
    result.push({
      key,
      label: cfg?.label ?? titleCaseTier(key),
      providerModel: cfg?.provider_model,
      colorCssVar: MODEL_COLORS[idx % MODEL_COLORS.length],
      softCssVar: MODEL_SOFT_COLORS[idx % MODEL_SOFT_COLORS.length],
      tint: MODEL_TINTS[idx % MODEL_TINTS.length],
      badgeTone,
    });
  });

  return result;
}
