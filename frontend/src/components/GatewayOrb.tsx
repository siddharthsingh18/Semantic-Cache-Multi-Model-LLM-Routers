import { useEffect, useRef, useState } from "react";
import { useFrameBudget, useHeavyCanvasSlot, useRegisterAnimation } from "../lib/frameBudget";
import { useReducedMotion } from "../lib/useReducedMotion";
import styles from "./GatewayOrb.module.css";
import type { Orb3DController, OrbQualityTier } from "./gatewayOrb3d";

export interface GatewayOrbProps {
  requestRateRpm?: number;
  cacheHits?: number;
  guardBlocks?: number;
  largeCalls?: number;
  prefer2d?: boolean;
  className?: string;
}

interface SpherePoint {
  x: number;
  y: number;
  z: number;
  band: number;
  phase: number;
}

interface OrbPalette {
  violet: string;
  magenta: string;
  teal: string;
  amber: string;
  isLight: boolean;
}

const POINT_COUNT = 1800;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

function buildSpherePoints(count: number): SpherePoint[] {
  const pts: SpherePoint[] = new Array<SpherePoint>(count);
  for (let i = 0; i < count; i += 1) {
    const y = 1 - (i / (count - 1)) * 2;
    const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = GOLDEN_ANGLE * i;
    const x = Math.cos(theta) * radiusAtY;
    const z = Math.sin(theta) * radiusAtY;
    const normalized = (y + 1) * 0.5;
    const blend = normalized + 0.14 * Math.sin(theta * 2.0 + y * 3.0) + 0.08 * Math.cos(i * 0.618);
    const band = blend < 0.35 ? 0 : blend < 0.67 ? 1 : 2;
    pts[i] = { x, y, z, band, phase: theta % (Math.PI * 2) };
  }
  return pts;
}

const SPHERE_POINTS = buildSpherePoints(POINT_COUNT);

function readTokenPalette(): OrbPalette {
  if (typeof window === "undefined" || typeof getComputedStyle !== "function") {
    return { violet: "", magenta: "", teal: "", amber: "", isLight: false };
  }
  const style = getComputedStyle(document.documentElement);
  return {
    violet: style.getPropertyValue("--color-accent-primary").trim(),
    magenta: style.getPropertyValue("--color-accent-secondary").trim(),
    teal: style.getPropertyValue("--color-accent-teal").trim(),
    amber: style.getPropertyValue("--color-status-warning").trim(),
    isLight: document.documentElement.dataset.moodTheme === "dawn",
  };
}

function makeGlowSprite(color: string): HTMLCanvasElement | null {
  if (typeof document === "undefined" || !color) return null;
  const sprite = document.createElement("canvas");
  sprite.width = 16;
  sprite.height = 16;
  const sctx = sprite.getContext("2d");
  if (!sctx) return null;

  const grad = sctx.createRadialGradient(8, 8, 0.5, 8, 8, 8);
  grad.addColorStop(0, color);
  grad.addColorStop(0.5, color);
  grad.addColorStop(1, "transparent");
  sctx.fillStyle = grad;
  sctx.fillRect(0, 0, 16, 16);
  return sprite;
}

export function GatewayOrb({
  requestRateRpm = 0,
  cacheHits = 0,
  guardBlocks = 0,
  largeCalls = 0,
  prefer2d = false,
  className,
}: GatewayOrbProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const fallbackCanvasRef = useRef<HTMLCanvasElement>(null);
  const webglCanvasRef = useRef<HTMLCanvasElement>(null);
  const orb3dRef = useRef<Orb3DController | null>(null);

  const [isVisibleOnScreen, setIsVisibleOnScreen] = useState(true);
  const [isTabVisible, setIsTabVisible] = useState(() =>
    typeof document === "undefined" ? true : !document.hidden,
  );
  const [webglReady, setWebglReady] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [qualityTier, setQualityTier] = useState<OrbQualityTier>("medium");
  const [themeRevision, setThemeRevision] = useState(0);

  const reducedMotion = useReducedMotion();
  const budget = useFrameBudget();
  const dataConstrained = budget.reducedData || budget.saveData;
  const particleMulRef = useRef(budget.particleMultiplier);
  particleMulRef.current = budget.particleMultiplier;
  const glowBlurRef = useRef(budget.glowBlurEnabled);
  glowBlurRef.current = budget.glowBlurEnabled;

  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") {
      return;
    }
    const syncTheme = () => {
      orb3dRef.current?.refreshThemeColors();
      setThemeRevision((rev) => rev + 1);
    };
    window.addEventListener("llm-gateway:mood-theme", syncTheme);
    window.addEventListener("llm-gateway:tier-theme", syncTheme);
    const observer =
      typeof MutationObserver !== "undefined" ? new MutationObserver(syncTheme) : null;
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-mood-theme", "data-tier-theme", "data-tier"],
    });
    return () => {
      window.removeEventListener("llm-gateway:mood-theme", syncTheme);
      window.removeEventListener("llm-gateway:tier-theme", syncTheme);
      observer?.disconnect();
    };
  }, []);

  const rateRef = useRef(requestRateRpm);
  rateRef.current = requestRateRpm;

  const signalsRef = useRef({ requestRateRpm, cacheHits, guardBlocks, largeCalls });
  signalsRef.current = { requestRateRpm, cacheHits, guardBlocks, largeCalls };

  const prevCountsRef = useRef({ cacheHits, guardBlocks, largeCalls });
  const effectsRef = useRef({
    tealRipple: 0,
    amberFlicker: 0,
    violetSwell: 0,
  });

  useEffect(() => {
    const prev = prevCountsRef.current;
    if (cacheHits > prev.cacheHits) {
      effectsRef.current.tealRipple = 1;
    }
    if (guardBlocks > prev.guardBlocks) {
      effectsRef.current.amberFlicker = 1;
    }
    if (largeCalls > prev.largeCalls) {
      effectsRef.current.violetSwell = 1;
    }
    prevCountsRef.current = { cacheHits, guardBlocks, largeCalls };

    orb3dRef.current?.setSignals({
      requestRateRpm,
      cacheHits,
      guardBlocks,
      largeCalls,
    });
  }, [requestRateRpm, cacheHits, guardBlocks, largeCalls]);

  const springRef = useRef({
    targetX: 0,
    targetY: 0,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
  });

  // Track tab visibility
  useEffect(() => {
    const onVisChange = () => {
      setIsTabVisible(!document.hidden);
    };
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, []);

  // Pause when scrolled off-screen via IntersectionObserver
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(0);
        if (entry) {
          setIsVisibleOnScreen(entry.isIntersecting);
        }
      },
      { threshold: 0.05 },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);

  const wantsAnimate = isVisibleOnScreen && isTabVisible && !reducedMotion && !dataConstrained;
  const canvasPermitted = useHeavyCanvasSlot("gateway-orb", {
    priority: 20,
    enabled: wantsAnimate,
  });
  const shouldAnimate = wantsAnimate && canvasPermitted;
  const shouldUseWebGL = !reducedMotion && !webglFailed && !prefer2d;

  useRegisterAnimation(webglReady ? "gateway-orb-3d" : "gateway-orb-2d", shouldAnimate);

  // Size fallback canvas cleanly with DPR capped at 2, and notify 3D renderer on resize
  const sizeRef = useRef({ cssSize: 220, dpr: 1 });
  useEffect(() => {
    const wrap = wrapRef.current;
    const fallbackCanvas = fallbackCanvasRef.current;
    if (!wrap) return;

    const applySize = (nextCssWidth: number) => {
      const cssSize = Math.max(120, Math.round(nextCssWidth || 220));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      sizeRef.current = { cssSize, dpr };

      if (fallbackCanvas) {
        const targetPx = Math.round(cssSize * dpr);
        if (fallbackCanvas.width !== targetPx || fallbackCanvas.height !== targetPx) {
          fallbackCanvas.width = targetPx;
          fallbackCanvas.height = targetPx;
        }
      }

      orb3dRef.current?.setSize(cssSize);
    };

    applySize(wrap.clientWidth);

    if (typeof ResizeObserver === "undefined") return;
    let rafResize = 0;
    const obs = new ResizeObserver((entries) => {
      const w = entries.at(0)?.contentRect.width ?? 0;
      if (w <= 0) return;
      window.cancelAnimationFrame(rafResize);
      rafResize = window.requestAnimationFrame(() => {
        applySize(w);
      });
    });
    obs.observe(wrap);
    return () => {
      window.cancelAnimationFrame(rafResize);
      obs.disconnect();
    };
  }, []);

  // Lazy-load OGL 3D renderer only when reduced motion is off
  useEffect(() => {
    if (!shouldUseWebGL) {
      setWebglReady(false);
      return;
    }

    const canvas = webglCanvasRef.current;
    if (!canvas) {
      return;
    }

    let cancelled = false;
    let disposeTimer = 0;

    const loadController = () => {
      if (cancelled) return;
      void import("./gatewayOrb3d")
        .then(({ createGatewayOrb3D }) => {
          if (cancelled) return;
          const controller = createGatewayOrb3D({
            canvas,
            initialCssSize: sizeRef.current.cssSize,
            initialSignals: signalsRef.current,
            onTierChange: (tier) => {
              if (!cancelled) setQualityTier(tier);
            },
            onContextLost: () => {
              if (!cancelled) {
                setWebglReady(false);
                setWebglFailed(true);
              }
            },
          });

          if (!controller) {
            setWebglFailed(true);
            setWebglReady(false);
            return;
          }

          orb3dRef.current = controller;
          controller.setBudgetConstraints?.({
            particleMultiplier: particleMulRef.current,
            shaderResolutionScale: budget.shaderResolutionScale,
            glowBlurEnabled: glowBlurRef.current,
          });
          controller.setPaused(!shouldAnimate);
          setWebglReady(true);
        })
        .catch(() => {
          if (!cancelled) {
            setWebglFailed(true);
            setWebglReady(false);
          }
        });
    };

    // Let 2D fallback canvas & LCP content paint before compiling 3D WebGL programs
    disposeTimer = window.setTimeout(loadController, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(disposeTimer);
      if (orb3dRef.current) {
        orb3dRef.current.dispose();
        orb3dRef.current = null;
      }
      setWebglReady(false);
    };
    // Intentionally initialize once per WebGL eligibility flip; pause/signals update via refs/methods
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldUseWebGL]);

  // Sync pause & FrameBudget quality constraints to active 3D controller
  useEffect(() => {
    orb3dRef.current?.setPaused(!shouldAnimate);
  }, [shouldAnimate]);

  useEffect(() => {
    orb3dRef.current?.setBudgetConstraints?.({
      particleMultiplier: budget.particleMultiplier,
      shaderResolutionScale: budget.shaderResolutionScale,
      glowBlurEnabled: budget.glowBlurEnabled,
    });
  }, [budget.particleMultiplier, budget.shaderResolutionScale, budget.glowBlurEnabled]);

  // Static reduced-motion / 2D fallback canvas renderer
  useEffect(() => {
    if (webglReady) {
      return;
    }
    const canvas = fallbackCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const palette = readTokenPalette();
    const sprites = {
      violet: makeGlowSprite(palette.violet),
      magenta: makeGlowSprite(palette.magenta),
      teal: makeGlowSprite(palette.teal),
      amber: makeGlowSprite(palette.amber),
    };

    let rafId = 0;
    let lastTime = performance.now();
    let spinAngle = 0.4;
    let breathPhase = 0;

    const drawFrame = (now: number, staticOnly: boolean) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const { cssSize, dpr } = sizeRef.current;
      const cx = cssSize * 0.5;
      const cy = cssSize * 0.5;

      const spring = springRef.current;
      const fx = effectsRef.current;

      if (!staticOnly) {
        const stiffness = 140;
        const damping = 16;
        const ax = (spring.targetX - spring.x) * stiffness - spring.vx * damping;
        const ay = (spring.targetY - spring.y) * stiffness - spring.vy * damping;
        spring.vx += ax * dt;
        spring.vy += ay * dt;
        spring.x += spring.vx * dt;
        spring.y += spring.vy * dt;

        const rateBoost = Math.min(2.6, rateRef.current / 90);
        breathPhase += dt * (1.25 + rateBoost * 1.4);
        spinAngle += dt * (0.18 + rateBoost * 0.14);

        fx.tealRipple = Math.max(0, fx.tealRipple - dt * 1.1);
        fx.amberFlicker = Math.max(0, fx.amberFlicker - dt * 1.5);
        fx.violetSwell = Math.max(0, fx.violetSwell - dt * 1.0);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssSize, cssSize);

      const breathe = Math.sin(breathPhase) * 0.045;
      const swellScale = fx.violetSwell * 0.09;
      const baseRadius = cssSize * (0.34 + breathe + swellScale);

      if (glowBlurRef.current && palette.violet && palette.magenta && palette.teal) {
        const halo = ctx.createRadialGradient(
          cx + spring.x * 12,
          cy + spring.y * 12,
          baseRadius * 0.2,
          cx,
          cy,
          baseRadius * 1.45,
        );
        halo.addColorStop(0, palette.magenta);
        halo.addColorStop(0.55, palette.violet);
        halo.addColorStop(1, "transparent");
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = 0.08 + fx.violetSwell * 0.1;
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(cx, cy, baseRadius * 1.45, 0, Math.PI * 2);
        ctx.fill();
      }

      const rotY = spinAngle + spring.x * 0.55;
      const rotX = 0.24 - spring.y * 0.45;
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);

      ctx.globalCompositeOperation = palette.isLight ? "source-over" : "lighter";
      const rippleFront = (1 - fx.tealRipple) * 2 - 1;

      const stride = particleMulRef.current < 0.4 ? 4 : particleMulRef.current < 0.75 ? 2 : 1;
      for (let i = 0; i < SPHERE_POINTS.length; i += stride) {
        const pt = SPHERE_POINTS[i];
        const wave = 1 + 0.055 * Math.sin(pt.phase * 3 + breathPhase * 1.3 + pt.y * 4);
        const sx = pt.x * wave;
        const sy = pt.y * wave;
        const sz = pt.z * wave;

        const x1 = sx * cosY - sz * sinY;
        const z1 = sx * sinY + sz * cosY;
        const y2 = sy * cosX - z1 * sinX;
        const z2 = sy * sinX + z1 * cosX;

        const depth = (z2 + 1.35) / 2.35;
        if (depth <= 0.15) continue;

        const px = cx + x1 * baseRadius + spring.x * depth * 10;
        const py = cy + y2 * baseRadius + spring.y * depth * 10;

        const isRippleBand = fx.tealRipple > 0.02 && Math.abs(pt.y - rippleFront) < 0.26;
        // Keep amber warning pulse smooth and strictly <= 1.2 Hz (< 3 Hz flash limit)
        const amberWave = 0.5 + 0.5 * Math.sin(i * 1.7 + breathPhase * 1.5);
        const isAmberAccent = fx.amberFlicker > 0.04 && (i % 5 === 0 || amberWave > 0.65);

        let sprite =
          pt.band === 0 ? sprites.violet : pt.band === 1 ? sprites.magenta : sprites.teal;
        let alpha = 0.12 + depth * 0.44;
        let dotSize = (1.1 + depth * 1.45) * (cssSize / 220);

        if (fx.violetSwell > 0.05 && pt.band !== 2) {
          sprite = sprites.violet;
          alpha = Math.min(0.95, alpha + fx.violetSwell * 0.25);
          dotSize *= 1 + fx.violetSwell * 0.22;
        }
        if (isRippleBand) {
          sprite = sprites.teal;
          alpha = Math.min(1, alpha + fx.tealRipple * 0.45);
          dotSize *= 1 + fx.tealRipple * 0.35;
        }
        if (isAmberAccent) {
          sprite = sprites.amber;
          alpha = Math.min(1, alpha + fx.amberFlicker * (0.35 + amberWave * 0.25));
        }

        ctx.globalAlpha = alpha;
        if (sprite) {
          ctx.drawImage(sprite, px - dotSize, py - dotSize, dotSize * 2, dotSize * 2);
        } else {
          ctx.fillStyle = palette.violet || "currentColor";
          ctx.fillRect(px - dotSize * 0.5, py - dotSize * 0.5, dotSize, dotSize);
        }
      }

      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    };

    if (!shouldAnimate) {
      drawFrame(performance.now(), true);
      return;
    }

    const loop = (now: number) => {
      drawFrame(now, false);
      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [shouldAnimate, webglReady, themeRevision]);

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    const clampedX = Math.max(-1, Math.min(1, nx));
    const clampedY = Math.max(-1, Math.min(1, ny));
    springRef.current.targetX = clampedX;
    springRef.current.targetY = clampedY;
    orb3dRef.current?.setPointerTarget(clampedX, clampedY);
  };

  const resetPointer = () => {
    springRef.current.targetX = 0;
    springRef.current.targetY = 0;
    orb3dRef.current?.setPointerTarget(0, 0);
  };

  const roundedRate = Math.max(0, Math.round(requestRateRpm));
  const rateLabel =
    roundedRate === 0
      ? "Gateway activity orb: idle at 0 requests per minute"
      : `Gateway activity orb: ${String(roundedRate)} requests per minute`;

  return (
    <div
      aria-label={rateLabel}
      className={className ? `${styles.orbWrap} ${className}` : styles.orbWrap}
      data-orb-renderer={webglReady ? "webgl3d" : reducedMotion ? "static2d" : "fallback2d"}
      data-quality-tier={webglReady ? qualityTier : "static"}
      data-rate-rpm={String(roundedRate)}
      data-reduced-motion={reducedMotion ? "true" : "false"}
      data-running={shouldAnimate ? "true" : "false"}
      data-testid="gateway-orb"
      onPointerCancel={resetPointer}
      onPointerDown={handlePointerMove}
      onPointerLeave={resetPointer}
      onPointerMove={handlePointerMove}
      onPointerUp={resetPointer}
      ref={wrapRef}
      role="img"
    >
      {!webglReady && (
        <canvas
          aria-hidden="true"
          className={styles.canvas}
          data-testid="gateway-orb-fallback"
          ref={fallbackCanvasRef}
        />
      )}
      {shouldUseWebGL && (
        <canvas
          aria-hidden="true"
          className={webglReady ? styles.canvas : styles.canvasHidden}
          data-testid="gateway-orb-3d"
          ref={webglCanvasRef}
        />
      )}
    </div>
  );
}
