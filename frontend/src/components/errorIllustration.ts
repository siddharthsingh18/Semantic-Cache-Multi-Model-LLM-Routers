import { isApiError } from "../lib/api";

export type StateIllustrationKind =
  "empty-dashboard" | "empty-log" | "offline" | "server-error" | "unauthorised";

export function classifyErrorIllustration(error: unknown): StateIllustrationKind {
  if (isApiError(error)) {
    if (error.isAuthError) return "unauthorised";
    if (error.kind === "network" || error.kind === "timeout") return "offline";
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return "offline";
  }
  if (error instanceof Error && /network|offline|fetch|timeout/i.test(error.message)) {
    return "offline";
  }
  return "server-error";
}
