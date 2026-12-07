import type { GatewayRecord } from "../../lib/types";

export function logRecordTint(record: GatewayRecord): "teal" | "amber" | "violet" | "indigo" {
  if (record.cache_reason === "blocked by slot guard") return "amber";
  if (record.cache_hit || record.model === "cache") return "teal";
  if (record.model === "large" || record.model.includes("70b") || record.model.includes("strong")) {
    return "violet";
  }
  return "indigo";
}
