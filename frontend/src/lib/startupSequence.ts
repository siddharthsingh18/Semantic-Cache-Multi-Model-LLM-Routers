import { useEffect, useState } from "react";
import { useReducedMotion } from "./useMediaQuery";

const STARTUP_SESSION_KEY = "oriel.gateway.startup_seen.v1";

export type StartupPhase = "logo" | "headline" | "cards" | "done";

export function resetStartupSequenceForTests(): void {
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage?.removeItem(STARTUP_SESSION_KEY);
    } catch {
      // Ignore storage issues
    }
  }
}

/**
 * Runs a non-blocking, skippable < 1.2 s choreography sequence once per tab
 * session and drops immediately to "done" under reduced motion.
 */
export function useStartupSequence(): { phase: StartupPhase; active: boolean; skip: () => void } {
  const reducedMotion = useReducedMotion();
  const [phase, setPhase] = useState<StartupPhase>(() => {
    if (reducedMotion || typeof window === "undefined") return "done";
    try {
      if (window.sessionStorage?.getItem(STARTUP_SESSION_KEY) === "1") return "done";
    } catch {
      // Ignore storage issues
    }
    return "logo";
  });

  const skip = () => {
    setPhase("done");
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage?.setItem(STARTUP_SESSION_KEY, "1");
      } catch {
        // Ignore storage issues
      }
    }
  };

  useEffect(() => {
    if (reducedMotion || phase === "done") return;

    const t1 = window.setTimeout(() => {
      setPhase("headline");
    }, 280);
    const t2 = window.setTimeout(() => {
      setPhase("cards");
    }, 620);
    const t3 = window.setTimeout(() => {
      setPhase("done");
      try {
        window.sessionStorage?.setItem(STARTUP_SESSION_KEY, "1");
      } catch {
        // Ignore
      }
    }, 1100);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        skip();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [reducedMotion, phase]);

  return {
    phase: reducedMotion ? "done" : phase,
    active: !reducedMotion && phase !== "done",
    skip,
  };
}
