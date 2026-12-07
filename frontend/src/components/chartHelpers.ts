export type HeatBand = "cold" | "warming" | "warm" | "hot";

export const MAX_FLOW_PARTICLES = 200;
const TARGET_HEAT_CELLS = 24;

export function bandForHitRate(rate: number): HeatBand {
  if (rate >= 0.8) return "hot";
  if (rate >= 0.55) return "warm";
  if (rate >= 0.25) return "warming";
  return "cold";
}

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

/**
 * Derives chronological bucket hit-rate cells from explicit `hitSeries` when available,
 * falling back smoothly to cost-savings + latency signals calibrated to overall `hitRate`.
 */
export function buildHeatCells({
  hitRate,
  hitSeries,
  cumCost,
  cumBase,
  latencies = [],
  total,
}: {
  hitRate: number;
  hitSeries?: number[];
  cumCost: number[];
  cumBase: number[];
  latencies?: number[];
  total: number;
}): number[] {
  if (total <= 0) return [];

  if (hitSeries && hitSeries.length > 0) {
    return hitSeries.slice(0, TARGET_HEAT_CELLS).map(clamp01);
  }

  const cellCount = Math.min(TARGET_HEAT_CELLS, Math.max(12, Math.min(total, TARGET_HEAT_CELLS)));
  const safeOverall = clamp01(hitRate);

  const seriesLen = Math.min(cumCost.length, cumBase.length);
  if (seriesLen >= 4) {
    const raw: number[] = [];
    for (let i = 0; i < cellCount; i++) {
      const startIdx = Math.floor((i * (seriesLen - 1)) / cellCount);
      const endIdx = Math.max(
        startIdx + 1,
        Math.min(seriesLen - 1, Math.floor(((i + 1) * (seriesLen - 1)) / cellCount)),
      );
      const dCost = Math.max(0, cumCost[endIdx] - (startIdx === 0 ? 0 : cumCost[startIdx]));
      const dBase = Math.max(0, cumBase[endIdx] - (startIdx === 0 ? 0 : cumBase[startIdx]));
      const savingsSignal = dBase > 1e-9 ? clamp01(1 - dCost / dBase) : safeOverall;
      raw.push(savingsSignal * 0.72 + safeOverall * 0.28);
    }
    return raw;
  }

  if (latencies.length >= 6) {
    const raw: number[] = [];
    for (let i = 0; i < cellCount; i++) {
      const start = Math.floor((i * latencies.length) / cellCount);
      const end = Math.max(start + 1, Math.floor(((i + 1) * latencies.length) / cellCount));
      let fastCount = 0;
      for (let j = start; j < end; j++) {
        if (latencies[j] <= 30) fastCount += 1;
      }
      const fastRatio = fastCount / (end - start);
      raw.push(clamp01(fastRatio * 0.65 + safeOverall * 0.35));
    }
    return raw;
  }

  const cells: number[] = [];
  for (let i = 0; i < cellCount; i++) {
    const t = cellCount === 1 ? 1 : i / (cellCount - 1);
    const warmupFactor = 0.72 + 0.34 * t;
    cells.push(clamp01(safeOverall * warmupFactor));
  }
  return cells;
}

/**
 * Computes particle count tied smoothly to real request rate (RPM) while strictly capping at 200.
 */
export function computeTargetParticleCount(requestRateRpm: number, total: number): number {
  if (total <= 0) return 0;
  const safeRate = Math.max(0, requestRateRpm);
  const baseFloor = Math.min(18, Math.max(10, Math.round(total * 0.06)));
  const rateContribution = Math.round(safeRate * 0.18);
  return Math.min(MAX_FLOW_PARTICLES, Math.max(baseFloor, 10 + rateContribution));
}
