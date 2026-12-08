import { useCallback, useEffect, useState } from "react";
import { useReducedMotion } from "./useReducedMotion";

export type StartupPhase = "running" | "skipped" | "done";

/** Total duration stays under 1.2s: logo draws (0ms), background fades up (100ms), headline (220ms), cards stagger at 60ms (320ms..1040ms). */
export const STARTUP_SEQUENCE_DURATION_MS = 1150;

const activeListeners = new Set<(phase: StartupPhase) => void>();
let currentPhase: StartupPhase = "running";
let finishTimerId: number | null = null;

function setStartupDomAttr(phase: StartupPhase): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.startup = phase;
}

function broadcastPhase(next: StartupPhase): void {
  currentPhase = next;
  setStartupDomAttr(next);
  for (const listener of activeListeners) {
    listener(next);
  }
}

export function skipStartupSequence(): void {
  if (finishTimerId !== null && typeof window !== "undefined") {
    window.clearTimeout(finishTimerId);
    finishTimerId = null;
  }
  if (currentPhase === "running") {
    broadcastPhase("skipped");
  }
}

export function resetStartupSequenceForTest(initialPhase: StartupPhase = "running"): void {
  if (finishTimerId !== null && typeof window !== "undefined") {
    window.clearTimeout(finishTimerId);
    finishTimerId = null;
  }
  currentPhase = initialPhase;
  setStartupDomAttr(initialPhase);
}

export function useStartupSequence(): {
  phase: StartupPhase;
  skip: () => void;
} {
  const reducedMotion = useReducedMotion();
  const [phase, setPhase] = useState<StartupPhase>(() => (reducedMotion ? "done" : currentPhase));

  useEffect(() => {
    if (reducedMotion) {
      if (finishTimerId !== null && typeof window !== "undefined") {
        window.clearTimeout(finishTimerId);
        finishTimerId = null;
      }
      broadcastPhase("done");
      setPhase("done");
      return;
    }

    setStartupDomAttr(currentPhase);
    setPhase(currentPhase);

    if (currentPhase !== "running") {
      return;
    }

    const listener = (next: StartupPhase) => {
      setPhase(next);
    };
    activeListeners.add(listener);

    if (finishTimerId === null && typeof window !== "undefined") {
      finishTimerId = window.setTimeout(() => {
        finishTimerId = null;
        if (currentPhase === "running") {
          broadcastPhase("done");
        }
      }, STARTUP_SEQUENCE_DURATION_MS);
    }

    const skipOnUserInput = () => {
      skipStartupSequence();
    };

    window.addEventListener("pointerdown", skipOnUserInput, { passive: true, once: true });
    window.addEventListener("touchstart", skipOnUserInput, { passive: true, once: true });
    window.addEventListener("wheel", skipOnUserInput, { passive: true, once: true });
    window.addEventListener("keydown", skipOnUserInput, { once: true });

    return () => {
      activeListeners.delete(listener);
      window.removeEventListener("pointerdown", skipOnUserInput);
      window.removeEventListener("touchstart", skipOnUserInput);
      window.removeEventListener("wheel", skipOnUserInput);
      window.removeEventListener("keydown", skipOnUserInput);
    };
  }, [reducedMotion]);

  const skip = useCallback(() => {
    skipStartupSequence();
  }, []);

  return { phase, skip };
}
