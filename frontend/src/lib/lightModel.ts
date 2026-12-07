import { useEffect } from "react";

const CARD_SELECTOR = "[data-glass-card='true']";
const FINE_HOVER_QUERY = "(hover: hover) and (pointer: fine)";

let mountCount = 0;
let cleanupSingleton: (() => void) | null = null;

function canUseFineHover(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(FINE_HOVER_QUERY).matches;
}

function attachSharedLightListener(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => {};
  }

  let canHover = canUseFineHover();
  const hoverMql =
    typeof window.matchMedia === "function" ? window.matchMedia(FINE_HOVER_QUERY) : null;

  let rafId = 0;
  let lastX = 0;
  let lastY = 0;
  let lastTarget: EventTarget | null = null;
  let activeCard: HTMLElement | null = null;
  let touchedCard: HTMLElement | null = null;

  const clearPointerLit = () => {
    if (rafId !== 0) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (activeCard) {
      activeCard.removeAttribute("data-pointer-lit");
      activeCard = null;
    }
  };

  const clearTouchLit = () => {
    if (touchedCard) {
      touchedCard.removeAttribute("data-touch-lit");
      touchedCard = null;
    }
  };

  const flushFrame = () => {
    rafId = 0;
    if (!canHover) {
      clearPointerLit();
      return;
    }

    const nextCard =
      lastTarget instanceof Element ? lastTarget.closest<HTMLElement>(CARD_SELECTOR) : null;

    // Batch layout read before any style/attribute writes to avoid layout thrashing.
    const rect = nextCard ? nextCard.getBoundingClientRect() : null;

    if (activeCard && activeCard !== nextCard) {
      activeCard.removeAttribute("data-pointer-lit");
    }

    if (nextCard && rect) {
      const mx = Math.round((lastX - rect.left) * 10) / 10;
      const my = Math.round((lastY - rect.top) * 10) / 10;
      nextCard.style.setProperty("--mx", `${String(mx)}px`);
      nextCard.style.setProperty("--my", `${String(my)}px`);
      if (activeCard !== nextCard) {
        nextCard.setAttribute("data-pointer-lit", "true");
      }
      activeCard = nextCard;
    } else {
      activeCard = null;
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch" || !canHover) {
      return;
    }
    lastX = event.clientX;
    lastY = event.clientY;
    lastTarget = event.target;
    if (rafId === 0) {
      rafId = window.requestAnimationFrame(flushFrame);
    }
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType !== "touch") {
      return;
    }
    clearPointerLit();
    clearTouchLit();
    const card =
      event.target instanceof Element ? event.target.closest<HTMLElement>(CARD_SELECTOR) : null;
    if (card && (card.dataset.pressable === "true" || card.tagName === "BUTTON")) {
      card.setAttribute("data-touch-lit", "true");
      touchedCard = card;
    }
  };

  const onHoverMediaChange = (event: MediaQueryListEvent) => {
    canHover = event.matches;
    if (!canHover) {
      clearPointerLit();
    }
  };

  const onDocumentLeave = () => {
    clearPointerLit();
    clearTouchLit();
  };

  document.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("pointerdown", onPointerDown, { passive: true });
  document.addEventListener("pointerup", clearTouchLit, { passive: true });
  document.addEventListener("pointercancel", clearTouchLit, { passive: true });
  document.addEventListener("pointerleave", onDocumentLeave, { passive: true });
  hoverMql?.addEventListener("change", onHoverMediaChange);

  return () => {
    clearPointerLit();
    clearTouchLit();
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerdown", onPointerDown);
    document.removeEventListener("pointerup", clearTouchLit);
    document.removeEventListener("pointercancel", clearTouchLit);
    document.removeEventListener("pointerleave", onDocumentLeave);
    hoverMql?.removeEventListener("change", onHoverMediaChange);
  };
}

/**
 * Installs one shared document-level rAF-throttled pointermove listener so every
 * GlassCard updates its local `--mx` / `--my` light coordinates without per-card listeners.
 */
export function useSharedLightModel(): void {
  useEffect(() => {
    mountCount += 1;
    if (mountCount === 1) {
      cleanupSingleton = attachSharedLightListener();
    }
    return () => {
      mountCount = Math.max(0, mountCount - 1);
      if (mountCount === 0 && cleanupSingleton) {
        cleanupSingleton();
        cleanupSingleton = null;
      }
    };
  }, []);
}
