/**
 * Shared single-listener rAF-throttled directional pointer light model.
 * Updates `--mx` and `--my` CSS custom properties only on the active lit card surface
 * so N cards incur zero per-card event listeners and sub-millisecond frame scripting.
 */

let listenerCount = 0;
let rafId = 0;
let pendingX = 0;
let pendingY = 0;
let pendingTarget: EventTarget | null = null;
let lastActiveSurface: HTMLElement | null = null;
let attached = false;

function supportsHoverSpotlight(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  const hover = window.matchMedia("(hover: hover)").matches;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return hover && !reduced;
}

function flushPointerLight(): void {
  rafId = 0;
  if (!supportsHoverSpotlight()) return;

  const targetEl = pendingTarget instanceof Element ? pendingTarget : null;
  const surface = targetEl?.closest<HTMLElement>("[data-light-surface='true']") ?? null;

  if (lastActiveSurface && lastActiveSurface !== surface) {
    lastActiveSurface.style.setProperty("--spot-active", "0");
    lastActiveSurface = null;
  }

  if (!surface) return;

  const rect = surface.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const mx = `${Math.round(pendingX - rect.left)}px`;
  const my = `${Math.round(pendingY - rect.top)}px`;

  surface.style.setProperty("--mx", mx);
  surface.style.setProperty("--my", my);
  surface.style.setProperty("--spot-active", "1");
  lastActiveSurface = surface;
}

function onPointerMove(event: PointerEvent): void {
  if (event.pointerType === "touch") return;
  pendingX = event.clientX;
  pendingY = event.clientY;
  pendingTarget = event.target;

  if (!rafId) {
    rafId = window.requestAnimationFrame(flushPointerLight);
  }
}

function onPointerLeaveWindow(): void {
  if (lastActiveSurface) {
    lastActiveSurface.style.setProperty("--spot-active", "0");
    lastActiveSurface = null;
  }
}

function attachGlobalLightListener(): void {
  if (attached || typeof window === "undefined") return;
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("pointerleave", onPointerLeaveWindow, { passive: true });
  attached = true;
}

function detachGlobalLightListener(): void {
  if (!attached || typeof window === "undefined") return;
  window.removeEventListener("pointermove", onPointerMove);
  document.removeEventListener("pointerleave", onPointerLeaveWindow);
  attached = false;
  if (rafId) {
    window.cancelAnimationFrame(rafId);
    rafId = 0;
  }
  onPointerLeaveWindow();
}

export function retainLightSurface(): () => void {
  listenerCount += 1;
  if (listenerCount === 1) {
    attachGlobalLightListener();
  }
  return () => {
    listenerCount = Math.max(0, listenerCount - 1);
    if (listenerCount === 0) {
      detachGlobalLightListener();
    }
  };
}

export function getLightListenerCountForTest(): number {
  return listenerCount;
}

export function isLightListenerAttachedForTest(): boolean {
  return attached;
}
