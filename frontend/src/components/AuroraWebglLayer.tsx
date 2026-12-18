import { type RefObject, useEffect, useRef, useState } from "react";
import { useFrameBudget, useRegisterAnimation } from "../lib/frameBudget";
import { motionClock } from "../lib/motionClock";
import { useActiveMoodTheme } from "../lib/moodStore";
import type { AuroraShaderHandle } from "./auroraShader";
import styles from "./AuroraBackground.module.css";

export interface AuroraWebglLayerProps {
  hostRef: RefObject<HTMLDivElement | null>;
  visible: boolean;
  reducedMotion: boolean;
  shaderActive: boolean;
  onActiveChange: (active: boolean) => void;
  onFailed: () => void;
}

export function AuroraWebglLayer({
  hostRef,
  visible,
  reducedMotion,
  shaderActive,
  onActiveChange,
  onFailed,
}: AuroraWebglLayerProps) {
  const activeTheme = useActiveMoodTheme();
  const budget = useFrameBudget();
  const shaderRef = useRef<AuroraShaderHandle | null>(null);
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);

  const [themeFading, setThemeFading] = useState(false);

  const registeredAllowed = useRegisterAnimation(
    "aurora-shader",
    shaderActive && visible && !reducedMotion && themeFading,
    {
      priority: 40,
      heavyCanvas: true,
    },
  );
  const auroraAllowed = themeFading ? registeredAllowed : !budget.saveData && !budget.busy;

  useEffect(() => {
    let cancelled = false;
    void import("./auroraShader").then(({ createAuroraShader }) => {
      const host = hostRef.current;
      if (cancelled || !host) return;

      const canvas = document.createElement("canvas");
      canvas.className = styles.shaderCanvas;
      canvas.dataset.testid = "aurora-shader-canvas";
      host.prepend(canvas);

      const handle = createAuroraShader(canvas, {
        onContextLost: () => {
          canvas.remove();
          canvasElRef.current = null;
          shaderRef.current = null;
          onActiveChange(false);
          onFailed();
        },
        onFrameMeasured: (drawMs) => {
          canvas.dataset.lastFrameMs = drawMs.toFixed(2);
        },
      });

      if (!handle) {
        canvas.remove();
        onActiveChange(false);
        onFailed();
        return;
      }

      canvasElRef.current = canvas;
      shaderRef.current = handle;
      onActiveChange(true);
    });

    return () => {
      cancelled = true;
      shaderRef.current?.destroy();
      shaderRef.current = null;
      canvasElRef.current?.remove();
      canvasElRef.current = null;
      onActiveChange(false);
    };
  }, [hostRef, onActiveChange, onFailed]);

  useEffect(() => {
    const shader = shaderRef.current;
    if (!shader) return;
    shader.setResolutionScale(budget.shaderScale);
    if (visible && !reducedMotion && !budget.saveData && auroraAllowed) {
      shader.resume();
    } else {
      shader.pause();
    }
  }, [visible, reducedMotion, budget.shaderScale, budget.saveData, auroraAllowed]);

  useEffect(() => {
    const shader = shaderRef.current;
    if (!shader) return;
    shader.refreshColors();
    if (reducedMotion) {
      setThemeFading(false);
      return;
    }
    setThemeFading(true);
    let elapsedMs = 0;
    const unsub = motionClock.subscribe({
      id: "aurora-theme-fade",
      phase: "update",
      priority: 30,
      intervalMs: 45,
      tick: (dtSec) => {
        elapsedMs += dtSec * 1000;
        shaderRef.current?.refreshColors();
        const keep = elapsedMs < 760;
        if (!keep) {
          setThemeFading(false);
        }
        return keep;
      },
    });
    return () => {
      setThemeFading(false);
      unsub();
    };
  }, [activeTheme, shaderActive, reducedMotion]);

  return null;
}
