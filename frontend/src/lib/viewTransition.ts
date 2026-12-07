import { flushSync } from "react-dom";

interface DocumentWithViewTransition {
  startViewTransition?: (callback: () => void) => {
    finished: Promise<void>;
    ready: Promise<void>;
    updateCallbackDone: Promise<void>;
  };
}

/**
 * Returns true when the browser implements the View Transitions API.
 */
export function supportsViewTransitions(): boolean {
  return (
    typeof document !== "undefined" &&
    typeof (document as unknown as DocumentWithViewTransition).startViewTransition === "function"
  );
}

/**
 * Runs a state update inside `document.startViewTransition` when supported and motion
 * is allowed, otherwise commits directly (allowing a CSS/WAAPI transform fallback).
 * Returns true when View Transitions API handled the transition.
 */
export function runSharedElementTransition({
  reducedMotion,
  update,
}: {
  reducedMotion: boolean;
  update: () => void;
}): boolean {
  if (!reducedMotion && supportsViewTransitions()) {
    const doc = document as unknown as DocumentWithViewTransition;
    doc.startViewTransition?.(() => {
      flushSync(update);
    });
    return true;
  }
  update();
  return false;
}
