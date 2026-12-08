import { useEffect, useSyncExternalStore } from "react";
import { isMotionReducedOrOff } from "./motionStore";

export type FrameBudgetStep = 0 | 1 | 2 | 3 | 4;

export interface QualityStepSpec {
  step: FrameBudgetStep;
  key: "no-parallax" | "reduced-blur" | "reduced-shader" | "reduced-particles" | "full";
  label: string;
  particleMultiplier: number;
  shaderResolutionScale: number;
  glowBlurEnabled: boolean;
  parallaxEnabled: boolean;
}

export const FRAME_BUDGET_STEPS: Record<FrameBudgetStep, QualityStepSpec> = {
  4: {
    step: 4,
    key: "full",
    label: "Full quality",
    particleMultiplier: 1,
    shaderResolutionScale: 1,
    glowBlurEnabled: true,
    parallaxEnabled: true,
  },
  3: {
    step: 3,
    key: "reduced-particles",
    label: "Step 1 · Particles 50%",
    particleMultiplier: 0.5,
    shaderResolutionScale: 1,
    glowBlurEnabled: true,
    parallaxEnabled: true,
  },
  2: {
    step: 2,
    key: "reduced-shader",
    label: "Step 2 · Shader 0.5×",
    particleMultiplier: 0.25,
    shaderResolutionScale: 0.5,
    glowBlurEnabled: true,
    parallaxEnabled: true,
  },
  1: {
    step: 1,
    key: "reduced-blur",
    label: "Step 3 · Glow blur off",
    particleMultiplier: 0.25,
    shaderResolutionScale: 0.5,
    glowBlurEnabled: false,
    parallaxEnabled: true,
  },
  0: {
    step: 0,
    key: "no-parallax",
    label: "Step 4 · Parallax off",
    particleMultiplier: 0.15,
    shaderResolutionScale: 0.5,
    glowBlurEnabled: false,
    parallaxEnabled: false,
  },
};

export const P95_FRAME_BUDGET_MS = 20;
export const DEGRADE_HOLD_MS = 2000;
export const RECOVER_CALM_MS = 10_000;
const ROLLING_WINDOW_SIZE = 90;
const MIN_SAMPLES_FOR_ADAPTATION = 8;

export interface FrameBudgetSnapshot {
  step: FrameBudgetStep;
  tierKey: QualityStepSpec["key"];
  tierLabel: string;
  particleMultiplier: number;
  shaderResolutionScale: number;
  glowBlurEnabled: boolean;
  parallaxEnabled: boolean;
  fps: number;
  p95FrameMs: number;
  lastFrameMs: number;
  sampleCount: number;
  overBudgetMs: number;
  calmMs: number;
  reducedMotion: boolean;
  reducedData: boolean;
  saveData: boolean;
  tabHidden: boolean;
  pageBusy: boolean;
  activeHeavyCanvas: string | null;
  registeredCanvases: readonly string[];
  activeAnimations: readonly string[];
}

interface NetworkInfoLike extends EventTarget {
  saveData?: boolean;
}

interface NavigatorWithConnection extends Navigator {
  connection?: NetworkInfoLike;
}

interface CanvasRegistration {
  id: string;
  priority: number;
  enabled: boolean;
}

const listeners = new Set<() => void>();
const telemetryListeners = new Set<() => void>();
const canvasRegistry = new Map<string, CanvasRegistration>();
const activeAnimationSet = new Set<string>();
const busySources = new Set<string>();

let initialized = false;
let rafId = 0;
let lastRafTs: number | null = null;
let samples: number[] = [];
let manualStep: FrameBudgetStep = 4;
let overBudgetMs = 0;
let calmMs = 0;
let lastFrameMs = 16.7;
let busyTimerId: number | null = null;
let timedBusy = false;

let envReducedMotion = false;
let envReducedData = false;
let envSaveData = false;
let envTabHidden = false;

function matchMediaSafe(query: string): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  try {
    return window.matchMedia(query).matches;
  } catch {
    return false;
  }
}

function readSaveData(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as NavigatorWithConnection;
  return Boolean(nav.connection?.saveData);
}

function computePercentile95(values: readonly number[]): number {
  if (values.length === 0) return 16.7;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1));
  return sorted[idx];
}

function computeMean(values: readonly number[]): number {
  if (values.length === 0) return 16.7;
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
  }
  return Math.max(1, sum / values.length);
}

function getMaxAllowedStep(): FrameBudgetStep {
  if (envReducedMotion) return 0;
  if (envReducedData || envSaveData) return 1;
  return 4;
}

function resolveHighestPriorityCanvas(): string | null {
  if (envTabHidden || envReducedMotion) return null;
  let winner: CanvasRegistration | null = null;
  for (const reg of canvasRegistry.values()) {
    if (!reg.enabled) continue;
    if (!winner || reg.priority > winner.priority) {
      winner = reg;
    }
  }
  return winner ? winner.id : null;
}

function syncDomAttributes(snap: FrameBudgetSnapshot): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.frameTier = String(snap.step);
  root.dataset.qualityBlur = snap.glowBlurEnabled ? "full" : "reduced";
  root.dataset.qualityParallax = snap.parallaxEnabled ? "on" : "off";
  root.dataset.reducedData = snap.reducedData || snap.saveData ? "true" : "false";
}

function buildSnapshot(): FrameBudgetSnapshot {
  const cappedStep = Math.min(manualStep, getMaxAllowedStep()) as FrameBudgetStep;
  const spec = FRAME_BUDGET_STEPS[cappedStep];
  const p95 = computePercentile95(samples);
  const meanMs = computeMean(samples);
  const fps = envTabHidden ? 0 : Math.min(144, Math.round(1000 / meanMs));
  const pageBusy = timedBusy || busySources.size > 0 || cappedStep < 4;

  return {
    step: cappedStep,
    tierKey: spec.key,
    tierLabel: spec.label,
    particleMultiplier: spec.particleMultiplier,
    shaderResolutionScale: spec.shaderResolutionScale,
    glowBlurEnabled: spec.glowBlurEnabled,
    parallaxEnabled: spec.parallaxEnabled && !envReducedMotion,
    fps,
    p95FrameMs: Number(p95.toFixed(1)),
    lastFrameMs: Number(lastFrameMs.toFixed(1)),
    sampleCount: samples.length,
    overBudgetMs: Math.round(overBudgetMs),
    calmMs: Math.round(calmMs),
    reducedMotion: envReducedMotion,
    reducedData: envReducedData,
    saveData: envSaveData,
    tabHidden: envTabHidden,
    pageBusy,
    activeHeavyCanvas: resolveHighestPriorityCanvas(),
    registeredCanvases: Array.from(canvasRegistry.values())
      .filter((c) => c.enabled)
      .map((c) => c.id)
      .sort(),
    activeAnimations: Array.from(activeAnimationSet).sort(),
  };
}

let cachedSnapshot: FrameBudgetSnapshot = buildSnapshot();

function refreshSnapshot(): void {
  cachedSnapshot = buildSnapshot();
  syncDomAttributes(cachedSnapshot);
  for (const listener of listeners) {
    listener();
  }
  for (const listener of telemetryListeners) {
    listener();
  }
}

let pendingNotifyTimer: number | null = null;
let pendingNotifyStructural = false;

function scheduleDeferredNotify(syncDom: boolean, notifyStructural: boolean): void {
  if (typeof window === "undefined") return;
  if (syncDom) {
    syncDomAttributes(cachedSnapshot);
  }
  if (notifyStructural) {
    pendingNotifyStructural = true;
  }
  if (pendingNotifyTimer !== null) return;
  pendingNotifyTimer = window.setTimeout(() => {
    const notifyAll = pendingNotifyStructural;
    pendingNotifyTimer = null;
    pendingNotifyStructural = false;
    if (notifyAll) {
      for (const listener of listeners) {
        listener();
      }
    }
    for (const listener of telemetryListeners) {
      listener();
    }
  }, 0);
}

function stepLoop(): void {
  if (typeof window === "undefined") return;
  const shouldRun =
    !envTabHidden &&
    !envReducedMotion &&
    (listeners.size > 0 ||
      telemetryListeners.size > 0 ||
      canvasRegistry.size > 0 ||
      activeAnimationSet.size > 0);

  if (!shouldRun) {
    if (rafId !== 0) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastRafTs = null;
    return;
  }

  if (rafId === 0) {
    lastRafTs = null;
    const tick = (now: number) => {
      if (envTabHidden || envReducedMotion) {
        rafId = 0;
        lastRafTs = null;
        return;
      }
      if (lastRafTs !== null) {
        const dt = now - lastRafTs;
        // Ignore unrealistic multi-frame browser suspend jumps (> 250ms)
        if (dt > 0 && dt < 250) {
          recordFrameSample(dt, true);
        }
      }
      lastRafTs = now;
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
  }
}

function readEnvironmentSignals(): void {
  envReducedMotion = isMotionReducedOrOff();
  envReducedData = matchMediaSafe("(prefers-reduced-data: reduce)");
  envSaveData = readSaveData();
  envTabHidden = typeof document !== "undefined" ? document.hidden : false;
}

function ensureInitialized(): void {
  if (initialized) return;
  initialized = true;
  readEnvironmentSignals();
  cachedSnapshot = buildSnapshot();
  syncDomAttributes(cachedSnapshot);

  if (typeof window === "undefined" || typeof document === "undefined") {
    return;
  }

  const onEnvChange = () => {
    readEnvironmentSignals();
    if (envTabHidden) {
      lastRafTs = null;
      overBudgetMs = 0;
    }
    refreshSnapshot();
    stepLoop();
  };

  if (typeof window.matchMedia === "function") {
    const rm = window.matchMedia("(prefers-reduced-motion: reduce)") as
      Partial<MediaQueryList> | undefined;
    const rd = window.matchMedia("(prefers-reduced-data: reduce)") as
      Partial<MediaQueryList> | undefined;
    if (rm && typeof rm.addEventListener === "function") {
      rm.addEventListener("change", onEnvChange);
    }
    if (rd && typeof rd.addEventListener === "function") {
      rd.addEventListener("change", onEnvChange);
    }
  }

  const nav = navigator as NavigatorWithConnection;
  if (
    nav.connection &&
    typeof (nav.connection as { addEventListener?: unknown }).addEventListener === "function"
  ) {
    nav.connection.addEventListener("change", onEnvChange);
  }
  document.addEventListener("visibilitychange", onEnvChange);
  window.addEventListener("llm-gateway:motion", onEnvChange);

  const onScrollActivity = () => {
    markPageBusy(260);
  };
  window.addEventListener("scroll", onScrollActivity, { capture: true, passive: true });
}

/**
 * Records a single frame duration sample (in ms), updating rolling p95 and
 * driving the 2 s degrade / 10 s recovery step ladder.
 */
export function recordFrameSample(deltaMs: number, deferNotify = false): void {
  ensureInitialized();
  if (envTabHidden || deltaMs <= 0) return;

  const prevStep = cachedSnapshot.step;
  const prevP95 = cachedSnapshot.p95FrameMs;
  const prevFps = cachedSnapshot.fps;

  lastFrameMs = deltaMs;
  samples.push(deltaMs);
  if (samples.length > ROLLING_WINDOW_SIZE) {
    samples.shift();
  }

  const maxStep = getMaxAllowedStep();
  if (manualStep > maxStep) {
    manualStep = maxStep;
  }

  if (samples.length >= MIN_SAMPLES_FOR_ADAPTATION) {
    const p95 = computePercentile95(samples);
    if (p95 > P95_FRAME_BUDGET_MS) {
      overBudgetMs += deltaMs;
      calmMs = 0;
      if (overBudgetMs >= DEGRADE_HOLD_MS) {
        if (manualStep > 0) {
          manualStep = (manualStep - 1) as FrameBudgetStep;
        }
        overBudgetMs = 0;
      }
    } else {
      overBudgetMs = 0;
      if (manualStep < maxStep) {
        calmMs += deltaMs;
        if (calmMs >= RECOVER_CALM_MS) {
          manualStep = Math.min(maxStep, manualStep + 1) as FrameBudgetStep;
          calmMs = 0;
        }
      } else {
        calmMs = 0;
      }
    }
  }

  const next = buildSnapshot();
  const structuralChanged = next.step !== prevStep;
  const telemetryChanged =
    structuralChanged ||
    Math.abs(next.p95FrameMs - prevP95) >= 0.5 ||
    Math.abs(next.fps - prevFps) >= 2 ||
    samples.length % 15 === 0;

  cachedSnapshot = next;
  if (deferNotify) {
    if (structuralChanged || telemetryChanged) {
      scheduleDeferredNotify(structuralChanged, structuralChanged);
    }
    return;
  }
  if (structuralChanged) {
    syncDomAttributes(cachedSnapshot);
    for (const listener of listeners) {
      listener();
    }
  }
  if (telemetryChanged) {
    for (const listener of telemetryListeners) {
      listener();
    }
  }
}

export function markPageBusy(durationMs = 260): void {
  ensureInitialized();
  if (typeof window === "undefined") return;
  const wasBusy = cachedSnapshot.pageBusy;
  timedBusy = true;
  if (busyTimerId !== null) {
    window.clearTimeout(busyTimerId);
  }
  busyTimerId = window.setTimeout(() => {
    busyTimerId = null;
    timedBusy = false;
    refreshSnapshot();
  }, durationMs);
  if (!wasBusy) {
    refreshSnapshot();
  }
}

export function setPageBusySource(source: string, active: boolean): void {
  ensureInitialized();
  const changed = active ? !busySources.has(source) : busySources.delete(source);
  if (active) {
    busySources.add(source);
  }
  if (changed) {
    refreshSnapshot();
  }
}

export function updateHeavyCanvasRegistration(
  id: string,
  priority: number,
  enabled: boolean,
): () => void {
  ensureInitialized();
  canvasRegistry.set(id, { id, priority, enabled });
  refreshSnapshot();
  stepLoop();
  return () => {
    if (canvasRegistry.delete(id)) {
      refreshSnapshot();
      stepLoop();
    }
  };
}

export function setAnimationActive(id: string, active: boolean): void {
  ensureInitialized();
  const changed = active ? !activeAnimationSet.has(id) : activeAnimationSet.delete(id);
  if (active) {
    activeAnimationSet.add(id);
  }
  if (changed) {
    refreshSnapshot();
    stepLoop();
  }
}

export function getFrameBudgetSnapshot(): FrameBudgetSnapshot {
  ensureInitialized();
  return cachedSnapshot;
}

export function subscribeFrameBudget(listener: () => void): () => void {
  ensureInitialized();
  listeners.add(listener);
  stepLoop();
  return () => {
    listeners.delete(listener);
    stepLoop();
  };
}

export function useFrameBudget(): FrameBudgetSnapshot {
  return useSyncExternalStore(subscribeFrameBudget, getFrameBudgetSnapshot, getFrameBudgetSnapshot);
}

export function subscribeFrameTelemetry(listener: () => void): () => void {
  ensureInitialized();
  telemetryListeners.add(listener);
  stepLoop();
  return () => {
    telemetryListeners.delete(listener);
    stepLoop();
  };
}

export function useFrameTelemetry(): FrameBudgetSnapshot {
  return useSyncExternalStore(
    subscribeFrameTelemetry,
    getFrameBudgetSnapshot,
    getFrameBudgetSnapshot,
  );
}

/**
 * Coordinates heavy canvases so at most one heavy canvas animates when the page is busy.
 */
export function useHeavyCanvasSlot(
  id: string,
  { priority, enabled }: { priority: number; enabled: boolean },
): boolean {
  const budget = useFrameBudget();

  useEffect(() => {
    return updateHeavyCanvasRegistration(id, priority, enabled);
  }, [id, priority, enabled]);

  if (!enabled || budget.tabHidden || budget.reducedMotion) {
    return false;
  }
  if (!budget.pageBusy) {
    return true;
  }
  return budget.activeHeavyCanvas === id;
}

export function useRegisterAnimation(id: string, active: boolean): void {
  useEffect(() => {
    setAnimationActive(id, active);
    return () => {
      setAnimationActive(id, false);
    };
  }, [id, active]);
}

export function resetFrameBudgetForTest(): void {
  initialized = false;
  if (typeof window !== "undefined" && rafId !== 0) {
    window.cancelAnimationFrame(rafId);
  }
  if (typeof window !== "undefined" && busyTimerId !== null) {
    window.clearTimeout(busyTimerId);
  }
  if (typeof window !== "undefined" && pendingNotifyTimer !== null) {
    window.clearTimeout(pendingNotifyTimer);
  }
  rafId = 0;
  busyTimerId = null;
  pendingNotifyTimer = null;
  lastRafTs = null;
  samples = [];
  manualStep = 4;
  overBudgetMs = 0;
  calmMs = 0;
  lastFrameMs = 16.7;
  timedBusy = false;
  busySources.clear();
  canvasRegistry.clear();
  activeAnimationSet.clear();
  ensureInitialized();
  refreshSnapshot();
}

export function syncEnvironmentHintsForTest(): void {
  readEnvironmentSignals();
  refreshSnapshot();
}
