export type SheetSnapPoint = "peek" | "half" | "full";

export const SHEET_SNAP_ORDER: readonly SheetSnapPoint[] = ["peek", "half", "full"];

export interface SheetSnapOffsets {
  /** Y offset from fully open top edge (0 = top of full height) */
  full: number;
  half: number;
  peek: number;
  close: number;
}

/**
 * Computes translateY targets for peek (34% visible), half (58% visible), full (92% visible), and closed.
 */
export function computeSnapOffsets(viewportHeight: number): SheetSnapOffsets {
  const vh = Math.max(320, viewportHeight);
  const fullHeight = Math.round(vh * 0.92);
  const halfHeight = Math.round(vh * 0.58);
  const peekHeight = Math.round(vh * 0.34);

  return {
    full: 0,
    half: Math.max(0, fullHeight - halfHeight),
    peek: Math.max(0, fullHeight - peekHeight),
    close: fullHeight + 36,
  };
}

/**
 * Progressive iOS-style rubber-band resistance beyond bounds (`overshoot` > 0 pushes progressively softer).
 */
export function applyRubberBand(overshoot: number, dimension = 320, constant = 0.55): number {
  const abs = Math.abs(overshoot);
  if (abs === 0) return 0;
  const sign = overshoot < 0 ? -1 : 1;
  const clampedDim = Math.max(120, dimension);
  const resisted = (abs * constant * clampedDim) / (clampedDim + abs * constant);
  return sign * resisted;
}

/**
 * Resolves the next snap point ("peek" | "half" | "full" | "close") using current Y offset and vertical fling velocity (px/s).
 */
export function resolveSheetFlingTarget({
  currentY,
  velocityY,
  offsets,
  currentSnap,
}: {
  currentY: number;
  velocityY: number;
  offsets: SheetSnapOffsets;
  currentSnap: SheetSnapPoint;
}): SheetSnapPoint | "close" {
  // Fast upward fling promotes to higher snap point
  if (velocityY < -380) {
    if (currentSnap === "peek" && currentY > offsets.half) return "half";
    return "full";
  }

  // Fast downward fling steps down or dismisses
  if (velocityY > 420) {
    if (velocityY > 950 || currentY >= offsets.peek - 16) return "close";
    if (currentSnap === "full" && currentY < offsets.half + 40) return "half";
    if (currentSnap === "half" && currentY < offsets.peek - 16) return "peek";
    return "close";
  }

  // Dragged significantly past peek -> dismiss
  if (currentY > offsets.peek + (offsets.close - offsets.peek) * 0.34) {
    return "close";
  }

  // Otherwise snap to nearest detent
  const candidates: Array<{ key: SheetSnapPoint; y: number }> = [
    { key: "full", y: offsets.full },
    { key: "half", y: offsets.half },
    { key: "peek", y: offsets.peek },
  ];

  let best = candidates[0];
  let bestDist = Math.abs(currentY - best.y);
  for (let i = 1; i < candidates.length; i += 1) {
    const dist = Math.abs(currentY - candidates[i].y);
    if (dist < bestDist) {
      best = candidates[i];
      bestDist = dist;
    }
  }
  return best.key;
}
