import type { StatsPopulatedResponse } from "./types";

export interface MilestoneEvent {
  id: string;
  title: string;
  description: string;
}

const STORAGE_KEY = "oriel.gateway.milestones.v1";

function loadSeenMilestones(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.sessionStorage?.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

let seenMilestones = loadSeenMilestones();

function markMilestoneSeen(id: string): void {
  seenMilestones.add(id);
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(Array.from(seenMilestones)));
    } catch {
      // Ignore storage failures
    }
  }
}

export function resetMilestonesForTests(): void {
  seenMilestones = new Set();
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage?.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage failures
    }
  }
}

const SAVINGS_MILESTONES = [50, 25, 10, 5, 1] as const;

/**
 * Checks whether telemetry crossed a celebration threshold (hit rate >= 80% or
 * round savings mark) that has not yet been shown in the current session.
 */
export function detectNewMilestone(
  prevSaved: number,
  prevHitRate: number,
  nextStats: StatsPopulatedResponse,
  reducedMotion: boolean,
): MilestoneEvent | null {
  if (reducedMotion || nextStats.n < 10) return null;

  const saved = Math.max(0, nextStats.baseline - nextStats.cost);

  if (nextStats.hit_rate >= 0.8 && prevHitRate < 0.8 && !seenMilestones.has("hit-rate-80")) {
    markMilestoneSeen("hit-rate-80");
    return {
      id: "hit-rate-80",
      title: "80%+ cache hit streak",
      description: `${String(Math.round(nextStats.hit_rate * 100))}% of recent prompts resolved from semantic cache.`,
    };
  }

  for (const amount of SAVINGS_MILESTONES) {
    const key = `saved-${String(amount)}`;
    if (saved >= amount && prevSaved < amount && !seenMilestones.has(key)) {
      markMilestoneSeen(key);
      return {
        id: key,
        title: `Passed $${String(amount)} saved`,
        description: `Cumulative savings reached $${saved.toFixed(2)} against the always-large baseline.`,
      };
    }
  }

  return null;
}
