import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "../lib/useReducedMotion";
import { Button, type ButtonPreviewState } from "./Button";
import styles from "./SendStopButton.module.css";

export interface SendStopButtonProps {
  running: boolean;
  onStop?: () => void;
  onSend?: () => void;
  disabled?: boolean;
  progress?: number;
  previewState?: ButtonPreviewState;
  sendLabel?: string;
  stopLabel?: string;
  className?: string;
  submitForm?: boolean;
}

type QuadPoints = [[number, number], [number, number], [number, number], [number, number]];

const SEND_ARROW_POINTS: QuadPoints = [
  [5, 4],
  [20, 12],
  [5, 20],
  [8.5, 12],
];

const STOP_SQUARE_POINTS: QuadPoints = [
  [7, 7],
  [17, 7],
  [17, 17],
  [7, 17],
];

const MORPH_DURATION_MS = 300;
const RING_RADIUS = 11;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function buildPath(pts: QuadPoints): string {
  return `M ${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)} L ${pts[1][0].toFixed(2)} ${pts[1][1].toFixed(2)} L ${pts[2][0].toFixed(2)} ${pts[2][1].toFixed(2)} L ${pts[3][0].toFixed(2)} ${pts[3][1].toFixed(2)} Z`;
}

function interpolatePoints(from: QuadPoints, to: QuadPoints, t: number): QuadPoints {
  const ease = 1 - Math.pow(1 - t, 3);
  return [
    [from[0][0] + (to[0][0] - from[0][0]) * ease, from[0][1] + (to[0][1] - from[0][1]) * ease],
    [from[1][0] + (to[1][0] - from[1][0]) * ease, from[1][1] + (to[1][1] - from[1][1]) * ease],
    [from[2][0] + (to[2][0] - from[2][0]) * ease, from[2][1] + (to[2][1] - from[2][1]) * ease],
    [from[3][0] + (to[3][0] - from[3][0]) * ease, from[3][1] + (to[3][1] - from[3][1]) * ease],
  ];
}

/**
 * Primary action button whose inline SVG icon smoothly morphs between a Send
 * arrow and a Stop square inside an SVG progress ring while a request runs.
 */
export function SendStopButton({
  running,
  onStop,
  onSend,
  disabled = false,
  progress,
  previewState = "default",
  sendLabel = "Send prompt",
  stopLabel = "Stop",
  className,
  submitForm = true,
}: SendStopButtonProps) {
  const reducedMotion = useReducedMotion();
  const [pathD, setPathD] = useState(() =>
    buildPath(running ? STOP_SQUARE_POINTS : SEND_ARROW_POINTS),
  );
  const currentPtsRef = useRef<QuadPoints>(running ? STOP_SQUARE_POINTS : SEND_ARROW_POINTS);

  useEffect(() => {
    const targetPts = running ? STOP_SQUARE_POINTS : SEND_ARROW_POINTS;
    if (reducedMotion || typeof window === "undefined") {
      currentPtsRef.current = targetPts;
      setPathD(buildPath(targetPts));
      return;
    }

    const startPts = currentPtsRef.current;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / MORPH_DURATION_MS);
      const nextPts = interpolatePoints(startPts, targetPts, t);
      currentPtsRef.current = nextPts;
      setPathD(buildPath(nextPts));
      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [running, reducedMotion]);

  const clampedProgress = progress !== undefined ? Math.max(0, Math.min(1, progress)) : undefined;
  const dashOffset =
    clampedProgress !== undefined
      ? RING_CIRCUMFERENCE * (1 - clampedProgress)
      : RING_CIRCUMFERENCE * 0.68;

  return (
    <Button
      aria-busy={running ? "true" : undefined}
      className={[styles.sendStopButton, running ? styles.running : "", className ?? ""]
        .filter(Boolean)
        .join(" ")}
      disabled={running ? false : disabled}
      onClick={(e) => {
        if (running) {
          e.preventDefault();
          e.stopPropagation();
          onStop?.();
        } else if (!submitForm) {
          onSend?.();
        }
      }}
      previewState={previewState}
      type={running ? "button" : submitForm ? "submit" : "button"}
      variant={running ? "ghost" : "primary"}
    >
      <span aria-hidden="true" className={styles.iconFrame}>
        <svg className={styles.ringSvg} viewBox="0 0 28 28">
          <circle className={styles.ringTrack} cx="14" cy="14" r={RING_RADIUS} />
          {running && (
            <circle
              className={clampedProgress !== undefined ? styles.ringDeterminate : styles.ringSweep}
              cx="14"
              cy="14"
              r={RING_RADIUS}
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
            />
          )}
        </svg>
        <svg className={styles.glyphSvg} viewBox="0 0 24 24">
          <path className={styles.glyphPath} d={pathD} />
        </svg>
      </span>
      <span>{running ? stopLabel : sendLabel}</span>
    </Button>
  );
}
