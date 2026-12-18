import { frameBudget } from "./frameBudget";
import { motionClock } from "./motionClock";

/**
 * Shared directional pointer & tilt light model routed through MotionClock.
 * Batches DOM reads (`getBoundingClientRect`) before CSS custom property writes
 * so N surfaces share one pointer listener, one shared angle, and zero layout thrash.
 */

let listenerCount = 0;
let unsubRead: (() => void) | null = null;
let unsubWrite: (() => void) | null = null;
let pendingX = 0;
let pendingY = 0;
let pendingTarget: EventTarget | null = null;
let lastActiveSurface: HTMLElement | null = null;
let attached = false;
let orientationAttached = false;
let pendingWrite: {
  surface: HTMLElement | null;
  mx: string;
  my: string;
  nx: number;
  ny: number;
} | null = null;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function supportsHoverSpotlight(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  const hover = window.matchMedia("(hover: hover)").matches;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return hover && !reduced;
}

function supportsParallax(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const modeOff =
    typeof document !== "undefined" &&
    (document.documentElement.dataset.motion === "reduced" ||
      document.documentElement.dataset.motion === "off");
  return !reduced && !modeOff && frameBudget.getSnapshot().parallax;
}

function readPointerLight(): boolean {
  unsubRead = null;
  pendingWrite = null;
  if (!supportsHoverSpotlight()) return false;

  const vw = Math.max(1, window.innerWidth || 1);
  const vh = Math.max(1, window.innerHeight || 1);
  const nx = clamp((pendingX / vw - 0.5) * 2, -1, 1);
  const ny = clamp((pendingY / vh - 0.5) * 2, -1, 1);

  const targetEl = pendingTarget instanceof Element ? pendingTarget : null;
  const surface = targetEl?.closest<HTMLElement>("[data-light-surface='true']") ?? null;
  if (!surface) {
    pendingWrite = { surface: null, mx: "0px", my: "0px", nx, ny };
    return false;
  }

  const rect = surface.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    pendingWrite = { surface: null, mx: "0px", my: "0px", nx, ny };
    return false;
  }

  pendingWrite = {
    surface,
    mx: `${Math.round(pendingX - rect.left)}px`,
    my: `${Math.round(pendingY - rect.top)}px`,
    nx,
    ny,
  };
  return false;
}

function applyParallaxAndAngle(nx: number, ny: number): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const deg = Math.round(((Math.atan2(ny, nx) * 180) / Math.PI + 270) % 360);
  root.style.setProperty("--light-angle", `${String(deg)}deg`);
  root.style.setProperty("--light-gx", `${((nx * 0.5 + 0.5) * 100).toFixed(1)}%`);
  root.style.setProperty("--light-gy", `${((ny * 0.5 + 0.5) * 100).toFixed(1)}%`);
  if (supportsParallax()) {
    root.style.setProperty("--hero-px", `${(nx * 8).toFixed(2)}px`);
    root.style.setProperty("--hero-py", `${(ny * 8).toFixed(2)}px`);
  } else {
    root.style.setProperty("--hero-px", "0px");
    root.style.setProperty("--hero-py", "0px");
  }
}

function writePointerLight(): boolean {
  unsubWrite = null;
  const job = pendingWrite;
  pendingWrite = null;
  if (!job) return false;

  applyParallaxAndAngle(job.nx, job.ny);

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

function onDeviceOrientation(event: DeviceOrientationEvent): void {
  if (!supportsParallax()) return;
  if (event.gamma === null || event.beta === null) return;
  const nx = clamp(event.gamma / 22, -1, 1);
  const ny = clamp((event.beta - 35) / 22, -1, 1);
  applyParallaxAndAngle(nx, ny);
}

function onPointerLeaveWindow(): void {
  if (lastActiveSurface) {
    lastActiveSurface.style.setProperty("--spot-active", "0");
    lastActiveSurface = null;
  }
  if (typeof document !== "undefined") {
    document.documentElement.style.setProperty("--hero-px", "0px");
    document.documentElement.style.setProperty("--hero-py", "0px");
  }
}

function attachGlobalLightListener(): void {
  if (attached || typeof window === "undefined") return;
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("pointerleave", onPointerLeaveWindow, { passive: true });
  if ("DeviceOrientationEvent" in window && !orientationAttached) {
    window.addEventListener("deviceorientation", onDeviceOrientation, { passive: true });
    orientationAttached = true;
  }
  attached = true;
}

function detachGlobalLightListener(): void {
  if (!attached || typeof window === "undefined") return;
  window.removeEventListener("pointermove", onPointerMove);
  document.removeEventListener("pointerleave", onPointerLeaveWindow);
  if (orientationAttached) {
    window.removeEventListener("deviceorientation", onDeviceOrientation);
    orientationAttached = false;
  }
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

/**
 * Casts soft optical tint from active Prism beams onto nearby Overview card borders
 * without modifying card text contrast or opaque backgrounds.
 */
export function setPrismLightCast(
  shares: { cache: number; small: number; large: number; blocked?: number } | null,
): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (!shares) {
    root.style.removeProperty("--prism-cast-rgb");
    root.style.removeProperty("--prism-cast-alpha");
    return;
  }
  const c = Math.max(0, shares.cache);
  const s = Math.max(0, shares.small);
  const l = Math.max(0, shares.large);
  const b = Math.max(0, shares.blocked ?? 0);
  const sum = Math.max(0.001, c + s + l + b * 0.5);
  // Teal (45,212,191), Violet (124,92,255), Indigo (167,139,250), Amber (251,191,36)
  const r = Math.round((c * 45 + s * 124 + l * 167 + b * 0.5 * 251) / sum);
  const g = Math.round((c * 212 + s * 92 + l * 139 + b * 0.5 * 191) / sum);
  const bl = Math.round((c * 191 + s * 255 + l * 250 + b * 0.5 * 36) / sum);
  root.style.setProperty("--prism-cast-rgb", `${String(r)} ${String(g)} ${String(bl)}`);
  root.style.setProperty("--prism-cast-alpha", "0.22");
}

export function getLightListenerCountForTest(): number {
  return listenerCount;
}

export function isLightListenerAttachedForTest(): boolean {
  return attached;
}
