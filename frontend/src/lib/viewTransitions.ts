import { flushSync } from "react-dom";

interface ViewTransitionDoc {
  startViewTransition?: (update: () => void) => { finished?: Promise<void> };
}

export type TransitionDirection = "forward" | "back";

export interface TransitionRunResult {
  mode: "view-transition" | "transform" | "instant";
}

const ROUTE_RANK: Record<string, number> = {
  "/": 0,
  "/ask": 1,
  "/log": 2,
  "/review": 3,
  "/analytics": 4,
  "/settings": 5,
};

let currentDirection: TransitionDirection = "forward";
let listenersAttached = false;

export function getNavigationDirection(): TransitionDirection {
  return currentDirection;
}

export function setNavigationDirection(dir: TransitionDirection): void {
  currentDirection = dir;
  if (typeof document !== "undefined") {
    document.documentElement.dataset.navDirection = dir;
  }
}

export function inferRouteDirection(fromPath: string, toPath: string): TransitionDirection {
  const fromRank = ROUTE_RANK[fromPath] ?? 0;
  const toRank = ROUTE_RANK[toPath] ?? 0;
  const dir: TransitionDirection = toRank < fromRank ? "back" : "forward";
  setNavigationDirection(dir);
  return dir;
}

function ensurePopstateListener(): void {
  if (listenersAttached || typeof window === "undefined") return;
  window.addEventListener(
    "popstate",
    () => {
      setNavigationDirection("back");
    },
    { passive: true },
  );
  listenersAttached = true;
}

export function supportsViewTransition(): boolean {
  if (typeof document === "undefined") return false;
  const doc = document as Document & ViewTransitionDoc;
  return typeof doc.startViewTransition === "function";
}

export function runViewTransition(
  applyUpdate: () => void,
  reducedMotion = false,
): TransitionRunResult {
  ensurePopstateListener();

  if (reducedMotion) {
    applyUpdate();
    return { mode: "instant" };
  }

  if (supportsViewTransition()) {
    const doc = document as Document & ViewTransitionDoc;
    try {
      doc.startViewTransition?.(() => {
        try {
          flushSync(applyUpdate);
        } catch {
          applyUpdate();
        }
      });
      return { mode: "view-transition" };
    } catch {
      applyUpdate();
      return { mode: "transform" };
    }
  }

  applyUpdate();
  return { mode: "transform" };
}

export function computeFlipTransform(
  sourceRect: DOMRect | null | undefined,
  targetEl: HTMLElement | null,
): string {
  if (!sourceRect || !targetEl) {
    return "translate3d(0, 18px, 0) scale(0.96)";
  }

  const targetRect = targetEl.getBoundingClientRect();
  if (targetRect.width <= 0 || targetRect.height <= 0 || sourceRect.width <= 0) {
    return "translate3d(0, 18px, 0) scale(0.96)";
  }

  const sourceCenterX = sourceRect.left + sourceRect.width / 2;
  const sourceCenterY = sourceRect.top + sourceRect.height / 2;
  const targetCenterX = targetRect.left + targetRect.width / 2;
  const targetCenterY = targetRect.top + targetRect.height / 2;

  const dx = sourceCenterX - targetCenterX;
  const dy = sourceCenterY - targetCenterY;
  const sx = Math.max(0.35, Math.min(1.2, sourceRect.width / targetRect.width));
  const sy = Math.max(0.25, Math.min(1.2, sourceRect.height / targetRect.height));

  return `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
}
