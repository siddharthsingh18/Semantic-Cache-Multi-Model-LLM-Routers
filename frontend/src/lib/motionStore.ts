import { useEffect, useSyncExternalStore } from "react";
import { useMediaQuery } from "./useMediaQuery";

export type MotionMode = "full" | "reduced" | "off";
export type MotionPreference = "system" | MotionMode;

export interface MotionModeOption {
  id: MotionMode;
  label: string;
  description: string;
}

export const MOTION_MODE_OPTIONS: MotionModeOption[] = [
  {
    id: "full",
    label: "Full",
    description: "Aurora WebGL shader, 3D orb, View Transitions, and staggered entrances",
  },
  {
    id: "reduced",
    label: "Reduced",
    description: "Gentle fades only; stops canvases, shaders, parallax, and View Transitions",
  },
  {
    id: "off",
    label: "Off",
    description: "Zero transitions or animations across CSS, canvases, shaders, and navigation",
  },
];

const MOTION_STORAGE_KEY = "gateway.motionPref.v1";
const listeners = new Set<() => void>();

export function isMotionMode(value: unknown): value is MotionMode {
  return value === "full" || value === "reduced" || value === "off";
}

export function isMotionPreference(value: unknown): value is MotionPreference {
  return value === "system" || isMotionMode(value);
}

function getSafeStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readStoredMotionPreference(): MotionPreference {
  const storage = getSafeStorage();
  if (!storage) return "system";
  try {
    const raw = storage.getItem(MOTION_STORAGE_KEY);
    return isMotionPreference(raw) ? raw : "system";
  } catch {
    return "system";
  }
}

export function readOsReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  const mql = window.matchMedia("(prefers-reduced-motion: reduce)") as
    Partial<MediaQueryList> | undefined;
  return Boolean(mql?.matches);
}

let currentPreference: MotionPreference = readStoredMotionPreference();

export function resolveMotionMode(
  preference: MotionPreference = currentPreference,
  osReduced: boolean = readOsReducedMotion(),
): MotionMode {
  if (preference !== "system") {
    return preference;
  }
  return osReduced ? "reduced" : "full";
}

export function getEffectiveMotionMode(): MotionMode {
  return resolveMotionMode(currentPreference, readOsReducedMotion());
}

export function isMotionReducedOrOff(): boolean {
  return getEffectiveMotionMode() !== "full";
}

export function applyMotionModeToDom(
  mode: MotionMode,
  pref: MotionPreference = currentPreference,
): void {
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (root.dataset.motion !== mode) {
      root.dataset.motion = mode;
    }
    root.dataset.motionPreference = pref;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("llm-gateway:motion", { detail: { mode, preference: pref } }),
    );
  }
}

function emit(): void {
  applyMotionModeToDom(getEffectiveMotionMode(), currentPreference);
  for (const listener of listeners) {
    listener();
  }
}

// Sync initial attribute immediately in browser environments before first paint
if (typeof document !== "undefined") {
  document.documentElement.dataset.motion = getEffectiveMotionMode();
  document.documentElement.dataset.motionPreference = currentPreference;
}

if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
  const mql = window.matchMedia("(prefers-reduced-motion: reduce)") as
    Partial<MediaQueryList> | undefined;
  if (mql && typeof mql.addEventListener === "function") {
    mql.addEventListener("change", () => {
      if (currentPreference === "system") {
        emit();
      }
    });
  }
}

export function getMotionPreference(): MotionPreference {
  return currentPreference;
}

export function setMotionPreference(next: MotionPreference): void {
  currentPreference = next;
  const storage = getSafeStorage();
  if (storage) {
    try {
      if (next === "system") {
        storage.removeItem(MOTION_STORAGE_KEY);
      } else {
        storage.setItem(MOTION_STORAGE_KEY, next);
      }
    } catch {
      // Ignore storage quota or security restrictions cleanly.
    }
  }
  emit();
}

export function reloadMotionPreferenceFromStorage(): void {
  currentPreference = readStoredMotionPreference();
  emit();
}

export function subscribeMotion(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMotionSettings(): {
  preference: MotionPreference;
  mode: MotionMode;
  isOverridingOs: boolean;
  osReduced: boolean;
  reducedMotion: boolean;
  disabledMotion: boolean;
} {
  const preference = useSyncExternalStore(
    subscribeMotion,
    getMotionPreference,
    getMotionPreference,
  );
  const osReduced = useMediaQuery("(prefers-reduced-motion: reduce)", false);
  const mode = resolveMotionMode(preference, osReduced);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.motion = mode;
      document.documentElement.dataset.motionPreference = preference;
    }
  }, [mode, preference]);

  return {
    preference,
    mode,
    isOverridingOs: preference !== "system",
    osReduced,
    reducedMotion: mode !== "full",
    disabledMotion: mode === "off",
  };
}

export function describeMotionReason(
  preference: MotionPreference,
  mode: MotionMode,
  osReduced: boolean,
): string {
  const label = mode === "full" ? "Full" : mode === "reduced" ? "Reduced" : "Off";
  if (preference !== "system") {
    const osLabel = osReduced ? "OS reduced" : "OS full";
    return `${label} · overrides ${osLabel}`;
  }
  return `${label} · follows OS (${osReduced ? "reduced motion" : "full motion"})`;
}
