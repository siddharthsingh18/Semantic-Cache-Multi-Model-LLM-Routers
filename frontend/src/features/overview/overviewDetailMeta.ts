import type { BadgeTone } from "../../components";

export type OverviewDetailKey = "requests" | "cache" | "guard" | "latency" | "accuracy";

export interface OverviewDetailMeta {
  key: OverviewDetailKey;
  title: string;
  tint: "violet" | "teal" | "indigo";
  badgeLabel: string;
  badgeTone: BadgeTone;
}

export const OVERVIEW_DETAIL_META: Record<OverviewDetailKey, OverviewDetailMeta> = {
  requests: {
    key: "requests",
    title: "Requests",
    tint: "indigo",
    badgeLabel: "Traffic",
    badgeTone: "neutral",
  },
  cache: {
    key: "cache",
    title: "Cache hit rate",
    tint: "teal",
    badgeLabel: "Cache",
    badgeTone: "cache",
  },
  guard: {
    key: "guard",
    title: "Near-misses blocked",
    tint: "violet",
    badgeLabel: "Slot guard",
    badgeTone: "large",
  },
  latency: {
    key: "latency",
    title: "Latency p50 / p95",
    tint: "indigo",
    badgeLabel: "Speed",
    badgeTone: "neutral",
  },
  accuracy: {
    key: "accuracy",
    title: "Accuracy",
    tint: "teal",
    badgeLabel: "Quality",
    badgeTone: "success",
  },
};

export function parseOverviewDetailKey(value: string | null): OverviewDetailKey | null {
  if (
    value === "requests" ||
    value === "cache" ||
    value === "guard" ||
    value === "latency" ||
    value === "accuracy"
  ) {
    return value;
  }
  return null;
}
