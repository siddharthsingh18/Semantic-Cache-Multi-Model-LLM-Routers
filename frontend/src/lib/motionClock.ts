export type MotionClockPhase = "read" | "update" | "write" | "render";

export interface MotionClockTask {
  id: string;
  phase?: MotionClockPhase;
  priority?: number;
  intervalMs?: number;
  tick: (dtSec: number, nowMs: number) => boolean | void;
}

interface InternalTask {
  id: string;
  phase: MotionClockPhase;
  priority: number;
  intervalMs: number;
  lastRunMs: number;
  tick: (dtSec: number, nowMs: number) => boolean | void;
}

const PHASE_ORDER: Record<MotionClockPhase, number> = {
  read: 0,
  update: 1,
  write: 2,
  render: 3,
};

const HARD_FRAME_BUDGET_MS = 12;

type FrameSampleObserver = (deltaMs: number, spentMs: number) => void;

/**
 * Single shared requestAnimationFrame scheduler with delta-time steps,
 * read->update->write->render phase batching, visibility pause, and hard frame budget.
 */
class SharedMotionClock {
  private tasks = new Map<string, InternalTask>();
  private observers = new Set<FrameSampleObserver>();
  private rafId = 0;
  private paused = false;
  private lastTickMs = 0;
  private visibilityAttached = false;

  constructor() {
    this.attachVisibility();
  }

  private attachVisibility(): void {
    if (this.visibilityAttached || typeof document === "undefined") return;
    this.visibilityAttached = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        this.stopRaf();
      } else if (!this.paused && this.tasks.size > 0) {
        this.ensureRunning();
      }
    });
  }

  subscribe(task: MotionClockTask): () => void {
    this.attachVisibility();
    const entry: InternalTask = {
      id: task.id,
      phase: task.phase ?? "update",
      priority: task.priority ?? 50,
      intervalMs: Math.max(0, task.intervalMs ?? 0),
      lastRunMs: typeof performance !== "undefined" ? performance.now() : 0,
      tick: task.tick,
    };
    this.tasks.set(task.id, entry);
    this.ensureRunning();
    return () => {
      this.tasks.delete(task.id);
      if (this.tasks.size === 0) {
        this.stopRaf();
      }
    };
  }

  onFrameSample(observer: FrameSampleObserver): () => void {
    this.observers.add(observer);
    return () => {
      this.observers.delete(observer);
    };
  }

  pause(): void {
    this.paused = true;
    this.stopRaf();
  }

  resume(): void {
    this.paused = false;
    if (this.tasks.size > 0) {
      this.ensureRunning();
    }
  }

  getActiveCount(): number {
    return this.tasks.size;
  }

  isRunning(): boolean {
    return this.rafId !== 0;
  }

  private ensureRunning(): void {
    if (typeof window === "undefined" || this.rafId || this.paused || this.tasks.size === 0) {
      return;
    }
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return;
    }
    this.lastTickMs = performance.now();
    this.rafId = window.requestAnimationFrame(this.frame);
  }

  private stopRaf(): void {
    if (this.rafId && typeof window !== "undefined") {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private frame = (nowMs: number): void => {
    this.rafId = 0;
    if (this.paused || this.tasks.size === 0) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;

    const frameStart = performance.now();
    const rawDeltaMs = Math.max(0.5, nowMs - this.lastTickMs);
    this.lastTickMs = nowMs;
    const dtSec = Math.min(0.05, Math.max(0.0005, rawDeltaMs / 1000));

    // Order read -> update -> write -> render (high priority first inside each phase)
    const ordered = Array.from(this.tasks.values()).sort((a, b) => {
      const phaseDiff = PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase];
      if (phaseDiff !== 0) return phaseDiff;
      return b.priority - a.priority;
    });

    for (const task of ordered) {
      if (!this.tasks.has(task.id)) continue;
      if (task.intervalMs > 0 && nowMs - task.lastRunMs < task.intervalMs) {
        continue;
      }
      const spent = performance.now() - frameStart;
      // Enforce hard per-frame budget for lower-priority tasks unless high-priority/read phase
      if (spent > HARD_FRAME_BUDGET_MS && task.priority < 70 && task.phase === "render") {
        continue;
      }
      const taskDt = task.intervalMs > 0 ? Math.min(0.25, (nowMs - task.lastRunMs) / 1000) : dtSec;
      task.lastRunMs = nowMs;
      const keepGoing = task.tick(Math.max(0.0005, taskDt), nowMs);
      if (keepGoing === false) {
        this.tasks.delete(task.id);
      }
    }

    const totalSpent = performance.now() - frameStart;
    if (rawDeltaMs < 250) {
      for (const obs of this.observers) {
        obs(rawDeltaMs, totalSpent);
      }
    }

    if (!this.paused && this.tasks.size > 0) {
      this.rafId = window.requestAnimationFrame(this.frame);
    }
  };

  resetForTests(): void {
    this.stopRaf();
    this.paused = false;
    this.tasks.clear();
    this.observers.clear();
  }
}

export const motionClock = new SharedMotionClock();
