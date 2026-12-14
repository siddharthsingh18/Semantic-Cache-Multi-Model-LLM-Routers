import { useEffect, useState } from "react";
import { useFrameBudget } from "../../lib/frameBudget";
import styles from "./PerfDebugOverlay.module.css";

/**
 * Development-only telemetry inspector toggled via Alt+Shift+P showing live
 * FPS, 95th-percentile frame time, governor quality tier, and active canvases.
 */
export function PerfDebugOverlay() {
  const [open, setOpen] = useState(false);
  const [backdropCount, setBackdropCount] = useState(0);
  const budget = useFrameBudget();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey && event.shiftKey && event.key.toLowerCase() === "p") {
        event.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    let count = 0;
    for (const el of document.querySelectorAll("*")) {
      const bf = window.getComputedStyle(el).backdropFilter;
      if (bf && bf !== "none") count += 1;
    }
    setBackdropCount(count);
  }, [open, budget.fps]);

  if (!open) return null;

  return (
    <aside
      aria-label="Performance budget debug overlay"
      className={styles.overlay}
      data-testid="perf-debug-overlay"
    >
      <div className={styles.row}>
        <strong>FrameBudget (Dev)</strong>
        <span>Alt+Shift+P</span>
      </div>
      <div className={styles.row}>
        <span>FPS / p95</span>
        <span>
          {budget.fps} fps / {budget.p95Ms.toFixed(1)} ms
        </span>
      </div>
      <div className={styles.row}>
        <span>Quality tier</span>
        <span>
          T{budget.qualityTier} (particles {Math.round(budget.particleScale * 100)}%, shader{" "}
          {Math.round(budget.shaderScale * 100)}%)
        </span>
      </div>
      <div className={styles.row}>
        <span>Backdrop layers</span>
        <span>{backdropCount}</span>
      </div>
      <div className={styles.row}>
        <span>Active canvases</span>
        <span>
          {budget.activeAnimations.length > 0 ? budget.activeAnimations.join(", ") : "idle"}
        </span>
      </div>
    </aside>
  );
}
