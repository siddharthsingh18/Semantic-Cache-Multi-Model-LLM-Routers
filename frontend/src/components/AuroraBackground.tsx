import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFrameBudget, useHeavyCanvasSlot, useRegisterAnimation } from "../lib/frameBudget";
import { useDocumentVisible } from "../lib/useDocumentVisible";
import { useLowPowerMode } from "../lib/useLowPowerMode";
import { useReducedMotion } from "../lib/useReducedMotion";
import styles from "./AuroraBackground.module.css";
import {
  type AuroraPalette,
  type AuroraTierTheme,
  type AuroraWebGLHandles,
  createAuroraWebGL,
  isAuroraTierTheme,
  resolveAuroraPalette,
} from "./auroraShader";

const RENDER_SCALE = 0.5;
const TARGET_FPS = 30;
const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;
const FRAME_JITTER_TOLERANCE_MS = 2.0;

export type AuroraFallbackReason = "none" | "webgl-unavailable" | "context-lost" | "reduced-motion";

export type AuroraPauseReason = "none" | "hidden" | "low-power" | "reduced-motion" | "busy-yield";

export interface AuroraBackgroundProps {
  /**
   * Active gateway tier theme (Prompt 26). Overrides `:root[data-tier-theme]` when set.
   */
  theme?: AuroraTierTheme;
  /**
   * Alias for `theme` (Prompt 26).
   */
  tierTheme?: AuroraTierTheme;
  /**
   * Optional explicit RGB (0..1) palette override for shader uniforms.
   */
  palette?: Partial<AuroraPalette>;
}

interface MutablePalette {
  base: [number, number, number];
  primary: [number, number, number];
  secondary: [number, number, number];
  thread: [number, number, number];
}

function clonePalette(p: AuroraPalette): MutablePalette {
  return {
    base: [p.base[0], p.base[1], p.base[2]],
    primary: [p.primary[0], p.primary[1], p.primary[2]],
    secondary: [p.secondary[0], p.secondary[1], p.secondary[2]],
    thread: [p.thread[0], p.thread[1], p.thread[2]],
  };
}

function lerpChannel(cur: number, target: number, alpha: number): number {
  return cur + (target - cur) * alpha;
}

function paletteChannelsEqual(a: AuroraPalette | null, b: AuroraPalette): boolean {
  if (!a) return false;
  for (let i = 0; i < 3; i += 1) {
    if (
      Math.abs(a.base[i] - b.base[i]) > 0.002 ||
      Math.abs(a.primary[i] - b.primary[i]) > 0.002 ||
      Math.abs(a.secondary[i] - b.secondary[i]) > 0.002 ||
      Math.abs(a.thread[i] - b.thread[i]) > 0.002
    ) {
      return false;
    }
  }
  return true;
}

function lerpPalette(cur: MutablePalette, target: AuroraPalette, alpha: number): void {
  for (let i = 0; i < 3; i += 1) {
    cur.base[i] = lerpChannel(cur.base[i], target.base[i], alpha);
    cur.primary[i] = lerpChannel(cur.primary[i], target.primary[i], alpha);
    cur.secondary[i] = lerpChannel(cur.secondary[i], target.secondary[i], alpha);
    cur.thread[i] = lerpChannel(cur.thread[i], target.thread[i], alpha);
  }
}

function readDomTierTheme(): AuroraTierTheme {
  if (typeof document === "undefined") {
    return "default";
  }
  const raw =
    document.documentElement.dataset.tierTheme ?? document.documentElement.dataset.tier ?? "";
  return isAuroraTierTheme(raw) ? raw : "default";
}

function isGlContextLost(gl: WebGLRenderingContext): boolean {
  return typeof gl.isContextLost === "function" && gl.isContextLost();
}

function syncCanvasResolution(
  container: HTMLElement | null,
  canvas: HTMLCanvasElement,
  gl: WebGLRenderingContext,
  renderScale: number,
): boolean {
  const cssW =
    container && container.clientWidth > 0
      ? container.clientWidth
      : typeof window !== "undefined" && window.innerWidth > 0
        ? window.innerWidth
        : 1280;
  const cssH =
    container && container.clientHeight > 0
      ? container.clientHeight
      : typeof window !== "undefined" && window.innerHeight > 0
        ? window.innerHeight
        : 720;

  const targetW = Math.max(1, Math.round(cssW * renderScale));
  const targetH = Math.max(1, Math.round(cssH * renderScale));

  const resized = canvas.width !== targetW || canvas.height !== targetH;
  if (resized) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  gl.viewport(0, 0, targetW, targetH);
  return resized;
}

export function AuroraBackground({ theme, tierTheme, palette }: AuroraBackgroundProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const glRef = useRef<WebGLRenderingContext | null>(null);
  const handlesRef = useRef<AuroraWebGLHandles | null>(null);

  const visible = useDocumentVisible();
  const lowPower = useLowPowerMode();
  const reducedMotion = useReducedMotion();
  const budget = useFrameBudget();

  const [webglAvailable, setWebglAvailable] = useState(true);
  const [contextLost, setContextLost] = useState(false);
  const [domTierTheme, setDomTierTheme] = useState<AuroraTierTheme>(readDomTierTheme);
  const [themeRevision, setThemeRevision] = useState(0);
  const colorSyncUntilRef = useRef(0);
  const activeTierRef = useRef<AuroraTierTheme>("default");
  const customPaletteRef = useRef<Partial<AuroraPalette> | undefined>(palette);
  customPaletteRef.current = palette;

  // Watch `:root` attributes/styles & custom events so Prompt 26 tier themes & mood themes shift uniforms live
  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") {
      return;
    }

    const syncDomTheme = () => {
      colorSyncUntilRef.current = performance.now() + 1400;
      setDomTierTheme(readDomTierTheme());
      setThemeRevision((rev) => rev + 1);
    };

    const onTierThemeEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ theme?: string } | undefined>).detail;
      if (detail?.theme && isAuroraTierTheme(detail.theme)) {
        document.documentElement.dataset.tierTheme = detail.theme;
      }
      syncDomTheme();
    };

    window.addEventListener("llm-gateway:tier-theme", onTierThemeEvent);
    window.addEventListener("llm-gateway:mood-theme", syncDomTheme);

    const observer =
      typeof MutationObserver !== "undefined" ? new MutationObserver(syncDomTheme) : null;
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-mood-theme", "data-tier-theme", "data-tier", "style", "class"],
    });

    // Re-sync after child route controllers (useMoodController) apply initial data-mood-theme
    syncDomTheme();

    return () => {
      window.removeEventListener("llm-gateway:tier-theme", onTierThemeEvent);
      window.removeEventListener("llm-gateway:mood-theme", syncDomTheme);
      observer?.disconnect();
    };
  }, []);

  const activeTierTheme: AuroraTierTheme = theme ?? tierTheme ?? domTierTheme;
  activeTierRef.current = activeTierTheme;

  const targetPalette = useMemo(
    () => resolveAuroraPalette(activeTierTheme, palette),
    // themeRevision ensures CSS custom property changes re-resolve even when tier name stays "default"
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeTierTheme, palette, themeRevision],
  );

  const targetPaletteRef = useRef<AuroraPalette>(targetPalette);
  targetPaletteRef.current = targetPalette;

  const currentPaletteRef = useRef<MutablePalette>(clonePalette(targetPalette));
  const lastDrawnPaletteRef = useRef<AuroraPalette | null>(null);
  const simTimeRef = useRef(0);

  const fallbackReason: AuroraFallbackReason = reducedMotion
    ? "reduced-motion"
    : contextLost
      ? "context-lost"
      : !webglAvailable
        ? "webgl-unavailable"
        : "none";

  const useCssFallback = fallbackReason !== "none";
  const effectiveRenderScale = RENDER_SCALE * budget.shaderResolutionScale;
  const renderScaleRef = useRef(effectiveRenderScale);
  renderScaleRef.current = effectiveRenderScale;

  const baseCanAnimate = visible && !lowPower && !reducedMotion;
  const canvasPermitted = useHeavyCanvasSlot("aurora-bg", {
    priority: 10,
    enabled: !useCssFallback && baseCanAnimate,
  });

  const pauseReason: AuroraPauseReason = reducedMotion
    ? "reduced-motion"
    : !visible
      ? "hidden"
      : lowPower
        ? "low-power"
        : !useCssFallback && !canvasPermitted
          ? "busy-yield"
          : "none";
  const isPaused = pauseReason !== "none";
  const pausedRef = useRef(isPaused);
  pausedRef.current = isPaused;
  const lowPowerRef = useRef(lowPower);
  lowPowerRef.current = lowPower;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  useRegisterAnimation("aurora-webgl", !useCssFallback && !isPaused);

  const drawFrame = useCallback((dtSec: number, snapColors: boolean) => {
    const canvas = canvasRef.current;
    const gl = glRef.current;
    const handles = handlesRef.current;
    if (!canvas || !gl || !handles || isGlContextLost(gl)) {
      return;
    }

    if (dtSec > 0) {
      simTimeRef.current += dtSec;
    }

    // Track 700ms @property CSS transitions live across frames so WebGL uniforms stay locked to CSS
    if (!snapColors && colorSyncUntilRef.current > performance.now()) {
      targetPaletteRef.current = resolveAuroraPalette(
        activeTierRef.current,
        customPaletteRef.current,
      );
    }

    if (snapColors) {
      currentPaletteRef.current = clonePalette(targetPaletteRef.current);
    } else {
      const blendAlpha = Math.min(1, 1 - Math.exp(-Math.max(0.016, dtSec) * 6));
      lerpPalette(currentPaletteRef.current, targetPaletteRef.current, blendAlpha);
    }

    syncCanvasResolution(rootRef.current, canvas, gl, renderScaleRef.current);

    const { uniforms, program, buffer, positionLocation } = handles;
    const cur = currentPaletteRef.current;

    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(positionLocation);
    gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

    if (uniforms.time) gl.uniform1f(uniforms.time, simTimeRef.current);
    if (uniforms.resolution) gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
    if (uniforms.baseColor) gl.uniform3f(uniforms.baseColor, cur.base[0], cur.base[1], cur.base[2]);
    if (uniforms.primaryColor) {
      gl.uniform3f(uniforms.primaryColor, cur.primary[0], cur.primary[1], cur.primary[2]);
    }
    if (uniforms.secondaryColor) {
      gl.uniform3f(uniforms.secondaryColor, cur.secondary[0], cur.secondary[1], cur.secondary[2]);
    }
    if (uniforms.threadColor) {
      gl.uniform3f(uniforms.threadColor, cur.thread[0], cur.thread[1], cur.thread[2]);
    }

    lastDrawnPaletteRef.current = targetPaletteRef.current;
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }, []);

  // Initialize / restore WebGL context and attach context loss handlers
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const cleanupHandles = () => {
      const gl = glRef.current;
      const handles = handlesRef.current;
      if (gl && handles) {
        gl.deleteBuffer(handles.buffer);
        gl.deleteProgram(handles.program);
      }
      handlesRef.current = null;
    };

    const initWebGL = () => {
      if (handlesRef.current) {
        return true;
      }
      const attrs: WebGLContextAttributes = {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: true,
        powerPreference: "low-power",
      };
      const gl =
        canvas.getContext("webgl", attrs) ??
        (canvas.getContext("experimental-webgl", attrs) as WebGLRenderingContext | null);

      if (!gl || isGlContextLost(gl)) {
        setWebglAvailable(false);
        return false;
      }

      const handles = createAuroraWebGL(gl);
      if (!handles) {
        setWebglAvailable(false);
        return false;
      }

      glRef.current = gl;
      handlesRef.current = handles;
      setWebglAvailable(true);
      return true;
    };

    const onContextLost = (event: Event) => {
      event.preventDefault();
      handlesRef.current = null;
      setContextLost(true);
    };

    const onContextRestored = () => {
      setContextLost(false);
    };

    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    if (!reducedMotion && !contextLost) {
      initWebGL();
    }

    return () => {
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      cleanupHandles();
      glRef.current = null;
    };
  }, [reducedMotion, contextLost, drawFrame]);

  // Keep canvas resolution synced to 50% of viewport on resize
  useEffect(() => {
    if (useCssFallback) {
      return;
    }

    const handleResize = () => {
      if (glRef.current && canvasRef.current) {
        const resized = syncCanvasResolution(
          rootRef.current,
          canvasRef.current,
          glRef.current,
          renderScaleRef.current,
        );
        if (resized && isPaused && !lowPowerRef.current && visibleRef.current) {
          drawFrame(0, true);
        }
      }
    };

    handleResize();

    const root = rootRef.current;
    let resizeObs: ResizeObserver | null = null;
    if (root && typeof ResizeObserver !== "undefined") {
      resizeObs = new ResizeObserver(handleResize);
      resizeObs.observe(root);
    }
    window.addEventListener("resize", handleResize, { passive: true });

    return () => {
      resizeObs?.disconnect();
      window.removeEventListener("resize", handleResize);
    };
  }, [useCssFallback, isPaused, drawFrame, effectiveRenderScale]);

  // Redraw a static frame if tier theme changes while paused (or on initial paused mount)
  useEffect(() => {
    if (
      !useCssFallback &&
      isPaused &&
      visible &&
      !paletteChannelsEqual(lastDrawnPaletteRef.current, targetPalette)
    ) {
      drawFrame(0, true);
    }
  }, [targetPalette, useCssFallback, isPaused, visible, drawFrame]);

  // 30 fps capped render loop (pauses when hidden, low-power, or reduced motion)
  useEffect(() => {
    if (useCssFallback || isPaused) {
      return;
    }

    let rafId = 0;
    let lastDrawNow = performance.now();
    let nextFrameAt = lastDrawNow + FRAME_INTERVAL_MS;

    drawFrame(0, false);

    const tick = (now: number) => {
      if (pausedRef.current) {
        return;
      }
      if (now + FRAME_JITTER_TOLERANCE_MS < nextFrameAt) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      const dtSec = Math.min(0.1, Math.max(0, (now - lastDrawNow) / 1000));
      lastDrawNow = now;
      nextFrameAt =
        now - nextFrameAt > FRAME_INTERVAL_MS
          ? now + FRAME_INTERVAL_MS
          : nextFrameAt + FRAME_INTERVAL_MS;

      drawFrame(dtSec, false);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [useCssFallback, isPaused, drawFrame]);

  return (
    <div
      aria-hidden="true"
      className={isPaused ? `${styles.root} ${styles.paused}` : styles.root}
      data-aurora-mode={useCssFallback ? "css" : "webgl"}
      data-fallback-reason={fallbackReason}
      data-fps-cap={String(TARGET_FPS)}
      data-pause-reason={pauseReason}
      data-paused={isPaused ? "true" : "false"}
      data-power-saver={lowPower ? "true" : "false"}
      data-resolution-scale={String(effectiveRenderScale)}
      data-testid="aurora-background"
      data-tier-theme={activeTierTheme}
      ref={rootRef}
    >
      <canvas
        aria-hidden="true"
        className={useCssFallback ? styles.canvasHidden : styles.canvas}
        data-testid="aurora-canvas"
        ref={canvasRef}
      />
      {useCssFallback && (
        <>
          <div className={`${styles.blob} ${styles.violet}`} data-aurora-blob="violet" />
          <div className={`${styles.blob} ${styles.magenta}`} data-aurora-blob="magenta" />
          <div className={`${styles.blob} ${styles.teal}`} data-aurora-blob="teal" />
        </>
      )}
    </div>
  );
}
