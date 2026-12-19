import { type RefObject, useEffect, useId, useState } from "react";
import { type AnalyticsTabId, useAnalyticsUi } from "../../features/analytics/analyticsStore";
import { motionClock } from "../../lib/motionClock";
import { useMotionMode } from "../../lib/motionStore";
import { useDocumentVisible } from "../../lib/useDocumentVisible";

const MAX_CONCURRENT_ENTRANCES = 2;
const ENTRANCE_DURATION_MS = 700;

const activeEntrances = new Set<string>();
const completedEntrances = new Set<string>();
const waitingListeners = new Set<() => void>();

function notifyQueue(): void {
  for (const cb of waitingListeners) cb();
}

export function getActiveChartAnimationCount(): number {
  return activeEntrances.size;
}

export function resetChartEntrancesForTests(): void {
  activeEntrances.clear();
  completedEntrances.clear();
  waitingListeners.clear();
}

export interface ChartEntranceResult {
  inView: boolean;
  animating: boolean;
  progress: number;
  ciOpacity: number;
}

/**
 * Coordinates single-shot viewport entrance animations via shared motionClock,
 * strictly enforcing <= 2 concurrent chart entrances in the viewport.
 */
export function useChartEntrance(
  ref: RefObject<Element | null>,
  keyId: string,
  tabId?: AnalyticsTabId,
): ChartEntranceResult {
  const uid = useId();
  const slotId = `${keyId}-${uid}`;
  const motionMode = useMotionMode();
  const docVisible = useDocumentVisible();
  const ui = useAnalyticsUi();
  const tabAlreadySeen = tabId ? ui.seenTabs.has(tabId) : false;

  const shouldAnimate = motionMode === "full" && !completedEntrances.has(keyId) && !tabAlreadySeen;

  const [inView, setInView] = useState(
    () => typeof IntersectionObserver === "undefined" || !shouldAnimate,
  );
  const [animating, setAnimating] = useState(false);
  const [progress, setProgress] = useState(() => (shouldAnimate ? 0 : 1));
  const [queueTick, setQueueTick] = useState(0);

  useEffect(() => {
    if (!shouldAnimate) {
      completedEntrances.add(keyId);
      setProgress(1);
      setAnimating(false);
      return undefined;
    }
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return undefined;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
            io.disconnect();
          }
        }
      },
      { threshold: 0.12 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, keyId, shouldAnimate]);

  useEffect(() => {
    if (!inView || !docVisible) return undefined;
    if (!shouldAnimate || completedEntrances.has(keyId)) {
      setProgress(1);
      setAnimating(false);
      return undefined;
    }
    if (activeEntrances.size >= MAX_CONCURRENT_ENTRANCES && !activeEntrances.has(slotId)) {
      const wake = () => setQueueTick((t) => t + 1);
      waitingListeners.add(wake);
      return () => {
        waitingListeners.delete(wake);
      };
    }

    activeEntrances.add(slotId);
    setAnimating(true);
    let elapsedMs = 0;

    const unsub = motionClock.subscribe({
      id: `chart-entrance-${slotId}`,
      phase: "update",
      priority: 40,
      tick: (dtSec) => {
        elapsedMs += dtSec * 1000;
        const linear = Math.min(1, elapsedMs / ENTRANCE_DURATION_MS);
        const eased = 1 - Math.pow(1 - linear, 3);
        setProgress(eased);
        if (linear >= 1) {
          completedEntrances.add(keyId);
          activeEntrances.delete(slotId);
          setAnimating(false);
          notifyQueue();
          return false;
        }
        return true;
      },
    });

    return () => {
      unsub();
      if (activeEntrances.delete(slotId)) {
        setAnimating(false);
        notifyQueue();
      }
    };
  }, [inView, docVisible, shouldAnimate, keyId, slotId, tabId, queueTick]);

  const ciOpacity =
    progress >= 0.8 ? Math.min(1, (progress - 0.8) / 0.2) : motionMode === "full" ? progress : 1;

  return { inView, animating, progress, ciOpacity };
}
