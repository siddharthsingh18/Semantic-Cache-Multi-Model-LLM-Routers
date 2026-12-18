import { useEffect, useState, useSyncExternalStore } from "react";
import { motionClock } from "./motionClock";

export type FrameQualityTier = 0 | 1 | 2 | 3 | 4 | 5;

export interface FrameBudgetSnapshot {
  fps: number;
  p95Ms: number;
  qualityTier: FrameQualityTier;
  particleScale: number;
  shaderScale: number;
  adaptiveDprScale: number;
  blurPx: number;
  glowBlurPx: number;
  refraction: boolean;
  parallax: boolean;
  orbTierCap: "high" | "medium" | "low";
  saveData: boolean;
  reducedData: boolean;
  activeAnimations: string[];
  busy: boolean;
}

interface ActiveEntry {
  priority: number;
  heavyCanvas: boolean;
}

const MAX_SAMPLES = 120;
const STEP_DOWN_P95_MS = 20;
const STEP_DOWN_HOLD_MS = 2000;
const STEP_UP_P95_MS = 16.5;
const STEP_UP_HOLD_MS = 10_000;

const TIER_PRESETS: Record<
  FrameQualityTier,
  {
    particleScale: number;
    shaderScale: number;
    adaptiveDprScale: number;
    blurPx: number;
    glowBlurPx: number;
    refraction: boolean;
    parallax: boolean;
    orbTierCap: "high" | "medium" | "low";
  }
> = {
  0: {
    particleScale: 1,
    shaderScale: 0.5,
    adaptiveDprScale: 1.0,
    blurPx: 24,
    glowBlurPx: 36,
    refraction: true,
    parallax: true,
    orbTierCap: "high",
  },
  1: {
    particleScale: 0.5,
    shaderScale: 0.38,
    adaptiveDprScale: 0.72,
    blurPx: 24,
    glowBlurPx: 36,
    refraction: true,
    parallax: true,
    orbTierCap: "medium",
  },
  2: {
    particleScale: 0.35,
    shaderScale: 0.34,
    adaptiveDprScale: 0.65,
    blurPx: 22,
    glowBlurPx: 32,
    refraction: true,
    parallax: true,
    orbTierCap: "medium",
  },
  3: {
    particleScale: 0.3,
    shaderScale: 0.32,
    adaptiveDprScale: 0.6,
    blurPx: 20,
    glowBlurPx: 28,
    refraction: false,
    parallax: true,
    orbTierCap: "low",
  },
  4: {
    particleScale: 0.25,
    shaderScale: 0.32,
    adaptiveDprScale: 0.55,
    blurPx: 16,
    glowBlurPx: 20,
    refraction: false,
    parallax: false,
    orbTierCap: "low",
  },
  5: {
    particleScale: 0.25,
    shaderScale: 0.32,
    adaptiveDprScale: 0.5,
    blurPx: 12,
    glowBlurPx: 8,
    refraction: false,
    parallax: false,
    orbTierCap: "low",
  },
};

function detectDataConstrained(): { saveData: boolean; reducedData: boolean } {
  if (typeof window === "undefined") return { saveData: false, reducedData: false };
  const reducedData = Boolean(
    typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-data: reduce)")?.matches,
  );
  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  const conn = nav.connection;
  const saveData =
    Boolean(conn?.saveData) || conn?.effectiveType === "2g" || conn?.effectiveType === "slow-2g";
  return { saveData, reducedData };
}

class FrameBudgetService {
  private samples: number[] = [];
  private qualityTier: FrameQualityTier = 0;
  private overBudgetMs = 0;
  private calmMs = 0;
  private unsubProbe: (() => void) | null = null;
  private unsubSample: (() => void) | null = null;
  private animations = new Map<string, ActiveEntry>();
  private listeners = new Set<() => void>();
  private snapshot: FrameBudgetSnapshot;

  constructor() {
    this.snapshot = this.computeSnapshot();
    this.attachClockObserver();
  }

  private attachClockObserver(): void {
    if (this.unsubSample) return;
    this.unsubSample = motionClock.onFrameSample((deltaMs) => {
      if (this.animations.size > 0 && deltaMs > 0 && deltaMs < 250) {
        this.pushSample(deltaMs);
      }
    });
  }

  private computeSnapshot(): FrameBudgetSnapshot {
    const preset = TIER_PRESETS[this.qualityTier];
    const { saveData, reducedData } = detectDataConstrained();
    const sorted = [...this.samples].sort((a, b) => a - b);
    const avg = sorted.length > 0 ? sorted.reduce((s, v) => s + v, 0) / sorted.length : 16.67;
    const p95Ms =
      sorted.length > 0
        ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]
        : 16.67;
    const fps = avg > 0 ? Math.min(120, Math.round(1000 / avg)) : 60;
    const constrained = saveData || reducedData;
    const lowEndDevice =
      typeof navigator !== "undefined" &&
      ((navigator.hardwareConcurrency || 8) <= 4 ||
        ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4);

    return {
      fps,
      p95Ms: Number(p95Ms.toFixed(1)),
      qualityTier: this.qualityTier,
      particleScale: constrained ? 0.25 : preset.particleScale,
      shaderScale: constrained ? 0.32 : preset.shaderScale,
      adaptiveDprScale: constrained ? 0.5 : preset.adaptiveDprScale,
      blurPx: preset.blurPx,
      glowBlurPx: preset.glowBlurPx,
      refraction: !constrained && !lowEndDevice && preset.refraction,
      parallax: !constrained && preset.parallax,
      orbTierCap: constrained ? "low" : preset.orbTierCap,
      saveData: constrained,
      reducedData,
      activeAnimations: Array.from(this.animations.keys()),
      busy: this.qualityTier >= 3 || p95Ms > STEP_DOWN_P95_MS,
    };
  }

  private applyToDom(snap: FrameBudgetSnapshot): void {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    root.dataset.qualityTier = String(snap.qualityTier);
    root.dataset.refraction = snap.refraction ? "on" : "off";
    root.dataset.parallax = snap.parallax ? "on" : "off";
    root.style.setProperty("--blur-glow", `${String(snap.glowBlurPx)}px`);
  }

  private notify(): void {
    const next = this.computeSnapshot();
    const prev = this.snapshot;
    if (
      next.qualityTier !== prev.qualityTier ||
      next.fps !== prev.fps ||
      next.p95Ms !== prev.p95Ms ||
      next.saveData !== prev.saveData ||
      next.busy !== prev.busy ||
      next.activeAnimations.join(",") !== prev.activeAnimations.join(",")
    ) {
      this.snapshot = next;
      this.applyToDom(next);
      for (const cb of this.listeners) {
        cb();
      }
    }
  }

  private ensureLoop(): void {
    if (typeof window === "undefined" || this.unsubProbe || this.animations.size === 0) return;
    this.attachClockObserver();
    this.unsubProbe = motionClock.subscribe({
      id: "frame-budget-probe",
      phase: "update",
      priority: 10,
      tick: () => this.animations.size > 0,
    });
  }

  pushSample(deltaMs: number): void {
    this.samples.push(deltaMs);
    if (this.samples.length > MAX_SAMPLES) {
      this.samples.shift();
    }

    const sorted = [...this.samples].sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];

    if (this.samples.length >= 16 && p95 > STEP_DOWN_P95_MS && deltaMs > 18) {
      this.overBudgetMs += deltaMs;
      this.calmMs = 0;
      if (this.overBudgetMs >= STEP_DOWN_HOLD_MS && this.qualityTier < 5) {
        this.qualityTier = (this.qualityTier + 1) as FrameQualityTier;
        this.overBudgetMs = 0;
        this.samples = [];
      }
    } else if (p95 <= STEP_UP_P95_MS && deltaMs <= STEP_UP_P95_MS) {
      this.calmMs += deltaMs;
      this.overBudgetMs = 0;
      if (this.calmMs >= STEP_UP_HOLD_MS && this.qualityTier > 0) {
        this.qualityTier = (this.qualityTier - 1) as FrameQualityTier;
        this.calmMs = 0;
        this.samples = [];
      }
    } else {
      this.overBudgetMs = Math.max(0, this.overBudgetMs - deltaMs * 0.25);
    }

    this.notify();
  }

  registerAnimation(
    id: string,
    opts: { priority?: number; heavyCanvas?: boolean } = {},
  ): () => void {
    this.animations.set(id, {
      priority: opts.priority ?? 50,
      heavyCanvas: opts.heavyCanvas ?? true,
    });
    this.ensureLoop();
    this.notify();
    return () => {
      this.animations.delete(id);
      if (this.animations.size === 0 && this.unsubProbe) {
        this.unsubProbe();
        this.unsubProbe = null;
      }
      this.notify();
    };
  }

  isHeavyCanvasAllowed(id: string): boolean {
    if (this.snapshot.saveData) return false;
    if (!this.snapshot.busy) return true;
    let bestId = id;
    let bestPriority = -1;
    for (const [entryId, meta] of this.animations.entries()) {
      if (meta.heavyCanvas && meta.priority > bestPriority) {
        bestPriority = meta.priority;
        bestId = entryId;
      }
    }
    return bestId === id;
  }

  getSnapshot(): FrameBudgetSnapshot {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  resetForTests(): void {
    this.unsubProbe?.();
    this.unsubProbe = null;
    this.samples = [];
    this.qualityTier = 0;
    this.overBudgetMs = 0;
    this.calmMs = 0;
    this.animations.clear();
    this.snapshot = this.computeSnapshot();
    this.applyToDom(this.snapshot);
    for (const cb of this.listeners) {
      cb();
    }
  }
}

export const frameBudget = new FrameBudgetService();

export function useFrameBudget(): FrameBudgetSnapshot {
  return useSyncExternalStore(
    (cb) => frameBudget.subscribe(cb),
    () => frameBudget.getSnapshot(),
    () => frameBudget.getSnapshot(),
  );
}

export function useRegisterAnimation(
  id: string,
  active: boolean,
  opts: { priority?: number; heavyCanvas?: boolean } = {},
): boolean {
  const [allowed, setAllowed] = useState(true);
  const priority = opts.priority ?? 50;
  const heavyCanvas = opts.heavyCanvas ?? true;

  useEffect(() => {
    if (!active) return undefined;
    const unregister = frameBudget.registerAnimation(id, { priority, heavyCanvas });
    const check = () => {
      setAllowed(frameBudget.isHeavyCanvasAllowed(id));
    };
    check();
    const unsub = frameBudget.subscribe(check);
    return () => {
      unsub();
      unregister();
    };
  }, [id, active, priority, heavyCanvas]);

  return active ? allowed : false;
}
