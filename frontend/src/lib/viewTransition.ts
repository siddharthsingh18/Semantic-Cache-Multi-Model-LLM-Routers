import { flushSync } from "react-dom";

export interface ViewTransitionHandle {
  finished: Promise<void>;
  ready: Promise<void>;
  updateCallbackDone: Promise<void>;
  skipTransition?: () => void;
}

interface DocumentWithViewTransition {
  startViewTransition?: (callback: () => void) => ViewTransitionHandle;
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
 * Low-level lifecycle wrapper around `document.startViewTransition` + `flushSync`.
 * Components must not call this directly; use `useTransition` instead.
 */
export function startViewTransitionCycle({
  reducedMotion,
  kind,
  beforeOldSnapshot,
  update,
  afterDomCommit,
  onFinished,
}: {
  reducedMotion: boolean;
  kind?: "route" | "route-pop" | "shared";
  beforeOldSnapshot?: () => void;
  update: () => void;
  afterDomCommit?: (usedViewTransition: boolean) => void;
  onFinished?: () => void;
}): boolean {
  if (!reducedMotion && supportsViewTransitions()) {
    const doc = document as unknown as DocumentWithViewTransition;
    const root = document.documentElement;
    if (kind) {
      root.dataset.vtKind = kind;
    }
    beforeOldSnapshot?.();

    const finish = () => {
      if (kind && root.dataset.vtKind === kind) {
        delete root.dataset.vtKind;
      }
      onFinished?.();
    };

    try {
      const vt = doc.startViewTransition?.(() => {
        flushSync(() => {
          update();
        });
        afterDomCommit?.(true);
      });
      if (vt) {
        void vt.finished.then(finish, finish);
      } else {
        finish();
      }
      return true;
    } catch {
      finish();
      return false;
    }
  }

  update();
  afterDomCommit?.(false);
  onFinished?.();
  return false;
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
