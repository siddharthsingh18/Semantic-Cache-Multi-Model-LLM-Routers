import { useEffect, useState } from "react";
import { useFrameTelemetry } from "../lib/frameBudget";
import styles from "./PerfDebugOverlay.module.css";

interface DomLayerCounts {
  visibleBackdropLayers: number;
  activeWillChangeLayers: number;
}

function measureDomLayers(): DomLayerCounts {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return { visibleBackdropLayers: 0, activeWillChangeLayers: 0 };
  }
  const elements = document.querySelectorAll<HTMLElement>("*");
  let visibleBackdropLayers = 0;
  let activeWillChangeLayers = 0;

  for (const el of elements) {
    const cs = getComputedStyle(el);
    const bf = cs.backdropFilter;
    if (bf && bf !== "none") {
      const rect = el.getBoundingClientRect();
      if (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.bottom >= 0 &&
        rect.right >= 0 &&
        rect.top <= window.innerHeight &&
        rect.left <= window.innerWidth
      ) {
        visibleBackdropLayers += 1;
      }
    }
    const wc = cs.willChange;
    if (wc && wc !== "auto") {
      activeWillChangeLayers += 1;
    }
  }
  return { visibleBackdropLayers, activeWillChangeLayers };
}

/**
 * Hidden performance diagnostic HUD toggled with `Alt + Shift + D`.
 * Displays live FPS, p95 frame time, FrameBudget quality tier, heavy-canvas
 * arbitration, active animations, and visible backdrop/will-change layer counts.
 */
export function PerfDebugOverlay() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey && event.shiftKey && event.code === "KeyD") {
        event.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  if (!open) {
    return null;
  }

  return (
    <PerfDebugPanel
      onClose={() => {
        setOpen(false);
      }}
    />
  );
}

function PerfDebugPanel({ onClose }: { onClose: () => void }) {
  const budget = useFrameTelemetry();
  const [domCounts, setDomCounts] = useState<DomLayerCounts>(() => measureDomLayers());

  useEffect(() => {
    const sync = () => {
      setDomCounts(measureDomLayers());
    };
    sync();
    const id = window.setInterval(sync, 400);
    return () => {
      window.clearInterval(id);
    };
  }, []);

  const hints: string[] = [];
  if (budget.reducedMotion) hints.push("reduced-motion");
  if (budget.reducedData) hints.push("reduced-data");
  if (budget.saveData) hints.push("save-data");
  if (budget.tabHidden) hints.push("tab-hidden");

  return (
    <aside
      aria-label="FrameBudget debug overlay"
      className={styles.panel}
      data-testid="perf-debug-overlay"
      role="region"
    >
      <div className={styles.header}>
        <span className={styles.heading}>FrameBudget HUD · Alt+Shift+D</span>
        <button
          aria-label="Close debug overlay"
          className={styles.closeBtn}
          onClick={onClose}
          type="button"
        >
          ×
        </button>
      </div>

      <dl className={styles.grid}>
        <div className={styles.row}>
          <dt>FPS</dt>
          <dd data-testid="debug-fps">{String(budget.fps)} fps</dd>
        </div>
        <div className={styles.row}>
          <dt>p95 frame</dt>
          <dd data-over={budget.p95FrameMs > 20 ? "true" : "false"} data-testid="debug-p95">
            {budget.p95FrameMs.toFixed(1)} ms ({budget.lastFrameMs.toFixed(1)} ms last)
          </dd>
        </div>
        <div className={styles.row}>
          <dt>Quality tier</dt>
          <dd data-testid="debug-tier">
            {String(budget.step)}/4 · {budget.tierLabel}
          </dd>
        </div>
        <div className={styles.row}>
          <dt>Scaling</dt>
          <dd>
            pts {Math.round(budget.particleMultiplier * 100)}% · res {budget.shaderResolutionScale}×
            · blur {budget.glowBlurEnabled ? "on" : "off"} · parallax{" "}
            {budget.parallaxEnabled ? "on" : "off"}
          </dd>
        </div>
        <div className={styles.row}>
          <dt>Heavy canvas</dt>
          <dd data-testid="debug-canvas">
            {budget.activeHeavyCanvas ?? "none"}
            {budget.pageBusy ? " (page busy)" : " (idle)"}
          </dd>
        </div>
        <div className={styles.row}>
          <dt>Active anims</dt>
          <dd data-testid="debug-animations">
            {budget.activeAnimations.length > 0 ? budget.activeAnimations.join(", ") : "none"}
          </dd>
        </div>
        <div className={styles.row}>
          <dt>Layers (DOM)</dt>
          <dd data-testid="debug-blur-count">
            blur {String(domCounts.visibleBackdropLayers)}/3 · will-change{" "}
            {String(domCounts.activeWillChangeLayers)}
          </dd>
        </div>
        {hints.length > 0 && (
          <div className={styles.row}>
            <dt>Hints</dt>
            <dd>{hints.join(", ")}</dd>
          </div>
        )}
      </dl>
    </aside>
  );
}
