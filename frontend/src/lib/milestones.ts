export const SAVINGS_MILESTONE_DOLLARS = [1, 5, 10, 25, 50, 100, 250, 500, 1000] as const;
export const HIT_RATE_MILESTONE = 0.8;

const STORAGE_KEY = "llm_gateway_milestones_v1";
let memoryCelebrated = new Set<string>();

export interface TelemetrySample {
  savedUsd: number;
  hitRate: number;
}

export interface MilestoneTrigger {
  keys: string[];
  title: string;
  description: string;
  crossedSavingsUsd: number | null;
  crossedHitRate80: boolean;
}

export function loadCelebratedMilestones(): Set<string> {
  if (typeof window === "undefined") {
    return new Set(memoryCelebrated);
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set(memoryCelebrated);
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set(memoryCelebrated);
    const set = new Set<string>(memoryCelebrated);
    for (const item of parsed) {
      if (typeof item === "string") set.add(item);
    }
    return set;
  } catch {
    return new Set(memoryCelebrated);
  }
}

export function saveCelebratedMilestones(keys: Iterable<string>): Set<string> {
  const merged = loadCelebratedMilestones();
  for (const key of keys) {
    merged.add(key);
  }
  memoryCelebrated = new Set(merged);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...merged]));
    } catch {
      // Ignore storage quota / private mode failures
    }
  }
  return merged;
}

export function resetCelebratedMilestonesForTest(): void {
  memoryCelebrated = new Set<string>();
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage failures
    }
  }
}

function formatMilestoneDollars(amount: number): string {
  return `$${amount.toLocaleString()}`;
}

export function evaluateMilestones(params: {
  prev: TelemetrySample | null;
  next: TelemetrySample;
  reducedMotion: boolean;
  celebrated?: Set<string>;
}): MilestoneTrigger | null {
  const { prev, next, reducedMotion } = params;
  if (reducedMotion || !prev) {
    return null;
  }

  const celebrated = params.celebrated ?? loadCelebratedMilestones();
  const newlyCrossedKeys: string[] = [];

  const crossedDollarMilestones: number[] = [];
  for (const amount of SAVINGS_MILESTONE_DOLLARS) {
    const key = `savings:${String(amount)}`;
    if (prev.savedUsd < amount && next.savedUsd >= amount && !celebrated.has(key)) {
      crossedDollarMilestones.push(amount);
      newlyCrossedKeys.push(key);
    }
  }

  const hitRateKey = "hit-rate:80";
  const crossedHitRate80 =
    prev.hitRate < HIT_RATE_MILESTONE &&
    next.hitRate >= HIT_RATE_MILESTONE &&
    !celebrated.has(hitRateKey);
  if (crossedHitRate80) {
    newlyCrossedKeys.push(hitRateKey);
  }

  if (newlyCrossedKeys.length === 0) {
    return null;
  }

  const highestDollar =
    crossedDollarMilestones.length > 0
      ? crossedDollarMilestones[crossedDollarMilestones.length - 1]
      : null;

  let title: string;
  let description: string;
  if (highestDollar !== null && crossedHitRate80) {
    title = `Milestone: ${formatMilestoneDollars(highestDollar)} saved & 80% hit rate`;
    description = `Savings crossed ${formatMilestoneDollars(highestDollar)} and cache hit rate reached ${String(Math.round(next.hitRate * 100))}%.`;
  } else if (highestDollar !== null) {
    title = `Milestone: ${formatMilestoneDollars(highestDollar)} saved`;
    description = `Total savings passed ${formatMilestoneDollars(highestDollar)} against the always-large baseline.`;
  } else {
    title = "Milestone: 80% cache hit rate";
    description = `Cache hit rate crossed 80% (now ${String(Math.round(next.hitRate * 100))}%).`;
  }

  return {
    keys: newlyCrossedKeys,
    title,
    description,
    crossedSavingsUsd: highestDollar,
    crossedHitRate80,
  };
}
