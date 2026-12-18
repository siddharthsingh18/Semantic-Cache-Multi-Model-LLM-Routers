import { useSyncExternalStore } from "react";
import { getEffectiveMotionMode } from "./motionStore";

const SOUNDS_KEY = "oriel.gateway.sounds.v1";

function readInitialSounds(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage?.getItem(SOUNDS_KEY) === "1";
  } catch {
    return false;
  }
}

let soundsEnabled = readInitialSounds();
let sharedCtx: AudioContext | null = null;
let userGestureSeen = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const cb of listeners) cb();
}

export function markSoundUserGesture(): void {
  userGestureSeen = true;
}

export function getSoundFxEnabled(): boolean {
  return soundsEnabled;
}

export function setSoundFxEnabled(enabled: boolean): void {
  soundsEnabled = enabled;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage?.setItem(SOUNDS_KEY, enabled ? "1" : "0");
    } catch {
      // Ignore storage unavailability
    }
  }
  notify();
}

export function useSoundFxEnabled(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    () => soundsEnabled,
    () => false,
  );
}

export type UiSoundKind = "tap" | "toggle" | "success";

/**
 * Plays a very quiet cosine-enveloped glass tone via Web Audio API.
 * Strictly off by default and never creates or resumes AudioContext prior to a real gesture.
 */
export function playUiSound(kind: UiSoundKind = "tap", explicitGesture = true): boolean {
  if (!soundsEnabled || typeof window === "undefined") return false;
  if (getEffectiveMotionMode() === "off") return false;

  const navActivation = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } })
    .userActivation?.hasBeenActive;
  if (!explicitGesture && !userGestureSeen && !navActivation) {
    return false;
  }
  userGestureSeen = true;

  try {
    const AudioCtor =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return false;
    if (!sharedCtx) sharedCtx = new AudioCtor();
    const ctx = sharedCtx;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    const baseFreq = kind === "success" ? 660 : kind === "toggle" ? 520 : 440;
    osc.type = "sine";
    osc.frequency.setValueAtTime(baseFreq, now);
    if (kind === "success") {
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.075);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.035, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (kind === "success" ? 0.14 : 0.075));

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
    return true;
  } catch {
    return false;
  }
}

export function resetSoundFxForTests(): void {
  soundsEnabled = false;
  userGestureSeen = false;
  sharedCtx = null;
  notify();
}
