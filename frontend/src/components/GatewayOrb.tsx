import { useEffect, useRef, useState } from "react";
import styles from "./GatewayOrb.module.css";

export interface GatewayOrbProps {
  requestRateRpm?: number;
  cacheHits?: number;
  guardBlocks?: number;
  largeCalls?: number;
  className?: string;
}

interface SpherePoint {
  x: number;
  y: number;
  z: number;
  band: number; // 0 = violet, 1 = magenta, 2 = teal
  phase: number;
}

interface OrbPalette {
  violet: string;
  magenta: string;
  teal: string;
  amber: string;
}

const POINT_COUNT = 2000;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

function buildSpherePoints(count: number): SpherePoint[] {
  const pts: SpherePoint[] = new Array<SpherePoint>(count);
  for (let i = 0; i < count; i++) {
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
    return { violet: "", magenta: "", teal: "", amber: "" };
  }
  const style = getComputedStyle(document.documentElement);
  return {
    violet: style.getPropertyValue("--color-accent-primary").trim(),
    magenta: style.getPropertyValue("--color-accent-secondary").trim(),
    teal: style.getPropertyValue("--color-accent-teal").trim(),
    amber: style.getPropertyValue("--color-status-warning").trim(),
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

function checkReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function GatewayOrb({
  requestRateRpm = 0,
  cacheHits = 0,
  guardBlocks = 0,
  largeCalls = 0,
  className,
}: GatewayOrbProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [isVisibleOnScreen, setIsVisibleOnScreen] = useState(true);
  const [isTabVisible, setIsTabVisible] = useState(() =>
    typeof document === "undefined" ? true : !document.hidden,
  );
  const [reducedMotion, setReducedMotion] = useState(checkReducedMotion);

  // Reactive animation signals stored in refs to avoid restarting the rAF loop
  const rateRef = useRef(requestRateRpm);
  rateRef.current = requestRateRpm;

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
  }, [cacheHits, guardBlocks, largeCalls]);

  // Pointer/finger spring state
  const springRef = useRef({
    targetX: 0,
    targetY: 0,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
  });

  // Track tab visibility and prefers-reduced-motion
  useEffect(() => {
    const onVisChange = () => {
      setIsTabVisible(!document.hidden);
    };
    document.addEventListener("visibilitychange", onVisChange);

    const mql =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    const onMotionChange = (event: MediaQueryListEvent) => {
      setReducedMotion(event.matches);
    };
    mql?.addEventListener("change", onMotionChange);

    return () => {
      document.removeEventListener("visibilitychange", onVisChange);
      mql?.removeEventListener("change", onMotionChange);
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

  // Size canvas cleanly with DPR capped at 2
  const sizeRef = useRef({ cssSize: 220, dpr: 1 });
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const applySize = (nextCssWidth: number) => {
      const cssSize = Math.max(120, Math.round(nextCssWidth || 220));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      sizeRef.current = { cssSize, dpr };
      const targetPx = Math.round(cssSize * dpr);
      if (canvas.width !== targetPx || canvas.height !== targetPx) {
        canvas.width = targetPx;
        canvas.height = targetPx;
      }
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

  const shouldAnimate = isVisibleOnScreen && isTabVisible && !reducedMotion;

  // Main Canvas 2D render / animation loop
  useEffect(() => {
    const canvas = canvasRef.current;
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
        // Spring physics toward pointer/finger
        const stiffness = 140;
        const damping = 16;
        const ax = (spring.targetX - spring.x) * stiffness - spring.vx * damping;
        const ay = (spring.targetY - spring.y) * stiffness - spring.vy * damping;
        spring.vx += ax * dt;
        spring.vy += ay * dt;
        spring.x += spring.vx * dt;
        spring.y += spring.vy * dt;

        // Pulse rate scales gently with recent request rate
        const rateBoost = Math.min(2.6, rateRef.current / 90);
        breathPhase += dt * (1.25 + rateBoost * 1.4);
        spinAngle += dt * (0.18 + rateBoost * 0.14);

        // Decay event effects
        fx.tealRipple = Math.max(0, fx.tealRipple - dt * 1.1);
        fx.amberFlicker = Math.max(0, fx.amberFlicker - dt * 2.4);
        fx.violetSwell = Math.max(0, fx.violetSwell - dt * 1.0);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssSize, cssSize);

      const breathe = Math.sin(breathPhase) * 0.045;
      const swellScale = fx.violetSwell * 0.09;
      const baseRadius = cssSize * (0.34 + breathe + swellScale);

      // Soft radial outer glow
      if (palette.violet && palette.magenta && palette.teal) {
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
        ctx.globalAlpha = 0.22 + fx.violetSwell * 0.16;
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

      ctx.globalCompositeOperation = "lighter";

      const rippleFront = (1 - fx.tealRipple) * 2 - 1;

      for (let i = 0; i < SPHERE_POINTS.length; i++) {
        const pt = SPHERE_POINTS[i];
        // Subtle harmonic wave on sphere surface
        const wave = 1 + 0.055 * Math.sin(pt.phase * 3 + breathPhase * 1.3 + pt.y * 4);
        const sx = pt.x * wave;
        const sy = pt.y * wave;
        const sz = pt.z * wave;

        // Rotate around Y then X
        const x1 = sx * cosY - sz * sinY;
        const z1 = sx * sinY + sz * cosY;
        const y2 = sy * cosX - z1 * sinX;
        const z2 = sy * sinX + z1 * cosX;

        const depth = (z2 + 1.35) / 2.35; // ~0.15 back .. 1.0 front
        if (depth <= 0.15) continue;

        const px = cx + x1 * baseRadius + spring.x * depth * 10;
        const py = cy + y2 * baseRadius + spring.y * depth * 10;

        const isRippleBand = fx.tealRipple > 0.02 && Math.abs(pt.y - rippleFront) < 0.26;
        const isFlicker =
          fx.amberFlicker > 0.04 && (i % 5 === 0 || Math.sin(i * 1.7 + breathPhase * 8) > 0.4);

        let sprite =
          pt.band === 0 ? sprites.violet : pt.band === 1 ? sprites.magenta : sprites.teal;
        let alpha = 0.14 + depth * 0.62;
        let dotSize = (1.35 + depth * 2.05) * (cssSize / 220);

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
        if (isFlicker) {
          sprite = sprites.amber;
          alpha = Math.min(1, alpha + fx.amberFlicker * 0.55);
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
  }, [shouldAnimate]);

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    springRef.current.targetX = Math.max(-1, Math.min(1, nx));
    springRef.current.targetY = Math.max(-1, Math.min(1, ny));
  };

  const resetPointer = () => {
    springRef.current.targetX = 0;
    springRef.current.targetY = 0;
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
      data-rate-rpm={String(roundedRate)}
      data-reduced-motion={reducedMotion ? "true" : "false"}
      data-running={shouldAnimate ? "true" : "false"}
      data-testid="gateway-orb"
      onPointerCancel={resetPointer}
      onPointerDown={handlePointerMove}
      onPointerLeave={resetPointer}
      onPointerMove={handlePointerMove}
      ref={wrapRef}
      role="img"
    >
      <canvas aria-hidden="true" className={styles.canvas} ref={canvasRef} />
    </div>
  );
}
