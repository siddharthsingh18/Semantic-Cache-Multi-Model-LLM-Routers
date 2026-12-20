import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useDocumentVisible } from "../lib/useDocumentVisible";
import { useReducedMotion } from "../lib/useMediaQuery";
import styles from "./AuroraBackground.module.css";

const AuroraWebglLayer = lazy(() =>
  import("./AuroraWebglLayer").then((m) => ({ default: m.AuroraWebglLayer })),
);

export function AuroraBackground() {
  const visible = useDocumentVisible();
  const reducedMotion = useReducedMotion();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [bootReady, setBootReady] = useState(false);
  const [shaderActive, setShaderActive] = useState(false);
  const [contextFailed, setContextFailed] = useState(false);

  const shouldTryShader = !reducedMotion && !contextFailed;
  const handleFailed = useCallback(() => {
    setContextFailed(true);
  }, []);

  useEffect(() => {
    if (!shouldTryShader) {
      setBootReady(false);
      setShaderActive(false);
      return;
    }

    if (typeof window.requestAnimationFrame === "function") {
      // Defer WebGL shader compile/link until after first paint & window load
      let startTimer: number | null = null;
      const schedule = () => {
        startTimer = window.setTimeout(() => {
          setBootReady(true);
        }, 450);
      };
      if (document.readyState === "complete") {
        schedule();
        return () => {
          if (startTimer !== null) window.clearTimeout(startTimer);
        };
      }
      window.addEventListener("load", schedule, { once: true });
      return () => {
        window.removeEventListener("load", schedule);
        if (startTimer !== null) window.clearTimeout(startTimer);
      };
    }

    setBootReady(true);
    return undefined;
  }, [shouldTryShader]);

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
      {bootReady && shouldTryShader && (
        <Suspense fallback={null}>
          <AuroraWebglLayer
            hostRef={hostRef}
            onActiveChange={setShaderActive}
            onFailed={handleFailed}
            reducedMotion={reducedMotion}
            shaderActive={shaderActive}
            visible={visible}
          />
        </Suspense>
      )}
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
