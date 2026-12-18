import { useCallback, useEffect, useState } from "react";
import { useReducedMotion } from "./useMediaQuery";

const STARTUP_SESSION_KEY = "oriel.gateway.startup_seen.v1";
const LAST_VISIT_KEY = "oriel.gateway.last_visit_ms.v1";
const DAY_MS = 24 * 60 * 60 * 1000;

export type StartupPhase = "logo" | "headline" | "cards" | "done";
export type StartupMode = "first" | "repeat" | "skip";

function readLastVisitMs(): number {
  if (typeof window === "undefined") return 0;
  try {
    const ls = window.localStorage?.getItem(LAST_VISIT_KEY);
    if (ls) {
      const n = Number(ls);
      if (Number.isFinite(n)) return n;
    }
  } catch {
    // Ignore localStorage unavailability (e.g. restricted contexts)
  }
  if (typeof document !== "undefined") {
    const m = /(?:^|;\s*)oriel_visit=(\d+)/.exec(document.cookie || "");
    if (m?.[1]) return Number(m[1]);
  }
  return 0;
}

export function resetStartupSequenceForTests(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage?.removeItem(STARTUP_SESSION_KEY);
  } catch {
    // Ignore
  }
  try {
    window.localStorage?.removeItem(LAST_VISIT_KEY);
  } catch {
    // Ignore
  }
  if (typeof document !== "undefined") {
    document.cookie = "oriel_visit=; Max-Age=0; Path=/; SameSite=Lax";
  }
}

function detectInitialStartupState(reducedMotion: boolean): {
  phase: StartupPhase;
  mode: StartupMode;
} {
  if (reducedMotion || typeof window === "undefined") {
    return { phase: "done", mode: "skip" };
  }
  try {
    if (window.sessionStorage?.getItem(STARTUP_SESSION_KEY) === "1") {
      return { phase: "done", mode: "skip" };
    }
    const lastMs = readLastVisitMs();
    const isRepeat = Number.isFinite(lastMs) && lastMs > 0 && Date.now() - lastMs < DAY_MS;
    return { phase: "logo", mode: isRepeat ? "repeat" : "first" };
  } catch {
    return { phase: "logo", mode: "first" };
  }
}

function markStartupCompleted(): void {
  if (typeof window === "undefined") return;
  const now = String(Date.now());
  try {
    window.sessionStorage?.setItem(STARTUP_SESSION_KEY, "1");
  } catch {
    // Ignore
  }
  try {
    window.localStorage?.setItem(LAST_VISIT_KEY, now);
  } catch {
    // Ignore
  }
  if (typeof document !== "undefined") {
    document.cookie = `oriel_visit=${now}; Max-Age=86400; Path=/; SameSite=Lax`;
  }
}

/**
 * Non-blocking, skippable entrance choreography:
 * - First visit (> 24 h): 1.12 s cadence (mark -> prism assemble & hero count-up -> KPIs)
 * - Returning visit (< 24 h): concise 400 ms entrance
 * - Reduced/Off motion: instant ("done")
 */
export function useStartupSequence(): {
  phase: StartupPhase;
  mode: StartupMode;
  active: boolean;
  skip: () => void;
} {
  const reducedMotion = useReducedMotion();
  const [initial] = useState(() => detectInitialStartupState(reducedMotion));
  const [phase, setPhase] = useState<StartupPhase>(initial.phase);
  const mode: StartupMode = reducedMotion ? "skip" : initial.mode;

  const skip = useCallback(() => {
    setPhase("done");
    markStartupCompleted();
  }, []);

  useEffect(() => {
    if (reducedMotion || phase === "done") return;

    const isRepeat = initial.mode === "repeat";
    const tHeadline = isRepeat ? 110 : 260;
    const tCards = isRepeat ? 230 : 580;
    const tDone = isRepeat ? 400 : 1120;

    const t1 = window.setTimeout(() => {
      setPhase("headline");
    }, tHeadline);
    const t2 = window.setTimeout(() => {
      setPhase("cards");
    }, tCards);
    const t3 = window.setTimeout(() => {
      setPhase("done");
      markStartupCompleted();
    }, tDone);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") skip();
    };
    const onPointerDown = () => {
      skip();
    };

    window.addEventListener("keydown", onKeyDown, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true, once: true });

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
    // Schedule startup choreography timers once when active; phase transitions must not cancel t2/t3.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reducedMotion]);

  return {
    phase: reducedMotion ? "done" : phase,
    mode,
    active: !reducedMotion && phase !== "done",
    skip,
  };
}
