import { useEffect, useId, useRef, useState } from "react";
import { motionClock } from "../lib/motionClock";
import { DEFAULT_SPRING_PRESETS, stepSpringValue } from "../lib/motionLanguage";
import { useReducedMotion } from "../lib/useMediaQuery";
import { Button } from "./Button";
import styles from "./SendMorphButton.module.css";

export interface SendMorphButtonProps {
  pending: boolean;
  disabled?: boolean;
  onCancel: () => void;
  previewState?: "default" | "hover" | "pressed" | "focus" | "disabled" | "loading";
}

// Aligned 4-vertex polygons so SVG path interpolation smoothly morphs every corner
const SEND_VERTS = [6, 6.5, 17, 11, 6, 15.5, 8.5, 11] as const;
const STOP_VERTS = [7.5, 7.5, 14.5, 7.5, 14.5, 14.5, 7.5, 14.5] as const;

function lerpVerts(t: number): string {
  const c = Math.max(0, Math.min(1, t));
  const coords = SEND_VERTS.map((s, idx) => (s + (STOP_VERTS[idx] - s) * c).toFixed(2));
  return `M${coords[0]} ${coords[1]} L${coords[2]} ${coords[3]} L${coords[4]} ${coords[5]} L${coords[6]} ${coords[7]} Z`;
}

/**
 * Primary Ask submit button that morphs smoothly between the directional send
 * arrow and a framed stop square encircled by an active progress ring.
 */
export function SendMorphButton({
  pending,
  disabled,
  onCancel,
  previewState,
}: SendMorphButtonProps) {
  const effectivePending = pending || previewState === "loading";
  const reducedMotion = useReducedMotion();
  const uid = useId().replace(/:/g, "");
  const target = effectivePending ? 1 : 0;
  const springRef = useRef({ value: target, velocity: 0 });
  const [morphT, setMorphT] = useState(target);

  useEffect(() => {
    if (reducedMotion) {
      springRef.current = { value: target, velocity: 0 };
      setMorphT(target);
      return;
    }
    const unsub = motionClock.subscribe({
      id: `send-morph-${uid}`,
      phase: "update",
      priority: 80,
      tick: (dtSec) => {
        const next = stepSpringValue(
          springRef.current,
          target,
          DEFAULT_SPRING_PRESETS.snappy,
          dtSec,
        );
        springRef.current = next;
        setMorphT(next.value);
        const settled = Math.abs(next.value - target) < 0.002 && Math.abs(next.velocity) < 0.005;
        if (settled) {
          springRef.current = { value: target, velocity: 0 };
          setMorphT(target);
        }
        return !settled;
      },
    });
    return () => {
      unsub();
    };
  }, [target, reducedMotion, uid]);

  return (
    <Button
      aria-label={effectivePending ? "Stop generating prompt" : undefined}
      data-morph-state={effectivePending ? "stop" : "send"}
      disabled={disabled && !effectivePending}
      onClick={effectivePending ? onCancel : undefined}
      previewState={previewState}
      type={effectivePending ? "button" : "submit"}
      variant="primary"
    >
      <span className={[styles.morphWrap, effectivePending ? styles.stop : ""].join(" ")}>
        <svg aria-hidden="true" className={styles.svg} viewBox="0 0 22 22">
          <circle className={styles.progressTrack} cx="11" cy="11" r="9" />
          <circle className={styles.progressRing} cx="11" cy="11" r="9" />
          <path className={styles.glyph} d={lerpVerts(morphT)} />
        </svg>
      </span>
      <span>{effectivePending ? "Stop" : "Send prompt"}</span>
    </Button>
  );
}
