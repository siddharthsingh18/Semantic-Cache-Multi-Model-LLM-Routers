import { motionClock } from "./motionClock";

/**
 * Shared single-listener directional pointer light model routed through MotionClock.
 * Batches DOM reads (`getBoundingClientRect`) in the read phase before CSS var writes
 * so N cards incur zero per-card event listeners and zero layout thrash.
 */

let listenerCount = 0;
let unsubRead: (() => void) | null = null;
let unsubWrite: (() => void) | null = null;
let pendingX = 0;
let pendingY = 0;
let pendingTarget: EventTarget | null = null;
let lastActiveSurface: HTMLElement | null = null;
let attached = false;
let pendingWrite: { surface: HTMLElement | null; mx: string; my: string } | null = null;

function supportsHoverSpotlight(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  const hover = window.matchMedia("(hover: hover)").matches;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return hover && !reduced;
}

function readPointerLight(): boolean {
  unsubRead = null;
  pendingWrite = null;
  if (!supportsHoverSpotlight()) return false;

  const targetEl = pendingTarget instanceof Element ? pendingTarget : null;
  const surface = targetEl?.closest<HTMLElement>("[data-light-surface='true']") ?? null;
  if (!surface) {
    pendingWrite = { surface: null, mx: "0px", my: "0px" };
    return false;
  }

  const rect = surface.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;

  pendingWrite = {
    surface,
    mx: `${Math.round(pendingX - rect.left)}px`,
    my: `${Math.round(pendingY - rect.top)}px`,
  };
  return false;
}

function writePointerLight(): boolean {
  unsubWrite = null;
  const job = pendingWrite;
  pendingWrite = null;
  if (!job) return false;

  if (lastActiveSurface && lastActiveSurface !== job.surface) {
    lastActiveSurface.style.setProperty("--spot-active", "0");
    lastActiveSurface = null;
  }

  if (!job.surface) return false;

  job.surface.style.setProperty("--mx", job.mx);
  job.surface.style.setProperty("--my", job.my);
  job.surface.style.setProperty("--spot-active", "1");
  lastActiveSurface = job.surface;
  return false;
}

function onPointerMove(event: PointerEvent): void {
  if (event.pointerType === "touch") return;
  pendingX = event.clientX;
  pendingY = event.clientY;
  pendingTarget = event.target;

  if (!unsubRead) {
    unsubRead = motionClock.subscribe({
      id: "light-model-read",
      phase: "read",
      priority: 95,
      tick: readPointerLight,
    });
  }
  if (!unsubWrite) {
    unsubWrite = motionClock.subscribe({
      id: "light-model-write",
      phase: "write",
      priority: 95,
      tick: writePointerLight,
    });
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
  unsubRead?.();
  unsubRead = null;
  unsubWrite?.();
  unsubWrite = null;
  pendingWrite = null;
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
