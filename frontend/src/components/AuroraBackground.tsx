import { useEffect, useRef, useState } from "react";
import { useFrameBudget, useRegisterAnimation } from "../lib/frameBudget";
import { motionClock } from "../lib/motionClock";
import { useActiveMoodTheme } from "../lib/moodStore";
import { useDocumentVisible } from "../lib/useDocumentVisible";
import { useReducedMotion } from "../lib/useMediaQuery";
import type { AuroraShaderHandle } from "./auroraShader";
import styles from "./AuroraBackground.module.css";

export function AuroraBackground() {
  const visible = useDocumentVisible();
  const reducedMotion = useReducedMotion();
  const activeTheme = useActiveMoodTheme();
  const budget = useFrameBudget();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const shaderRef = useRef<AuroraShaderHandle | null>(null);
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);
  const [shaderActive, setShaderActive] = useState(false);
  const [contextFailed, setContextFailed] = useState(false);

  const shouldTryShader = !reducedMotion && !contextFailed;
  const auroraAllowed = useRegisterAnimation(
    "aurora-shader",
    shaderActive && visible && !reducedMotion,
    {
      priority: 40,
      heavyCanvas: true,
    },
  );

  useEffect(() => {
    if (!shouldTryShader) {
      shaderRef.current?.destroy();
      shaderRef.current = null;
      canvasElRef.current?.remove();
      canvasElRef.current = null;
      setShaderActive(false);
      return;
    }

    let cancelled = false;
    let startTimer = 0;

    const bootShader = () => {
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
            setContextFailed(true);
            setShaderActive(false);
          },
          onFrameMeasured: (drawMs) => {
            canvas.dataset.lastFrameMs = drawMs.toFixed(2);
          },
        });

        if (!handle) {
          canvas.remove();
          setContextFailed(true);
          setShaderActive(false);
          return;
        }

        canvasElRef.current = canvas;
        shaderRef.current = handle;
        setShaderActive(true);
      });
    };

    // Defer WebGL shader compile/link until after initial hydration & paint so first paint uses instant CSS aurora
    if (typeof window.requestAnimationFrame === "function") {
      startTimer = window.setTimeout(bootShader, 120);
    } else {
      bootShader();
    }

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      shaderRef.current?.destroy();
      shaderRef.current = null;
      canvasElRef.current?.remove();
      canvasElRef.current = null;
    };
  }, [shouldTryShader]);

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
    if (reducedMotion) return;
    let elapsedMs = 0;
    const unsub = motionClock.subscribe({
      id: "aurora-theme-fade",
      phase: "update",
      priority: 30,
      intervalMs: 45,
      tick: (dtSec) => {
        elapsedMs += dtSec * 1000;
        shaderRef.current?.refreshColors();
        return elapsedMs < 760;
      },
    });
    return () => {
      unsub();
    };
  }, [activeTheme, shaderActive, reducedMotion]);

  const classes = [
    styles.backdrop,
    !visible ? styles.paused : "",
    reducedMotion ? styles.static : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      aria-hidden="true"
      className={classes}
      data-aurora-mode={shaderActive ? "webgl" : "css-fallback"}
      data-aurora-paused={!visible || reducedMotion ? "true" : "false"}
      data-reduced-motion={reducedMotion ? "true" : "false"}
      data-testid="aurora-background"
      ref={hostRef}
    >
      {!shaderActive && (
        <>
          <div className={`${styles.orb} ${styles.violet}`} />
          <div className={`${styles.orb} ${styles.magenta}`} />
          <div className={`${styles.orb} ${styles.teal}`} />
        </>
      )}
    </div>
  );
}
