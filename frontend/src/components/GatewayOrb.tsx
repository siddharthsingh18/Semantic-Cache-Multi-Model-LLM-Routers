import { type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { useFrameBudget, useRegisterAnimation } from "../lib/frameBudget";
import { motionClock } from "../lib/motionClock";
import { useDocumentVisible } from "../lib/useDocumentVisible";
import { useReducedMotion } from "../lib/useMediaQuery";
import type { OrbQualityTier, OrbWebGlHandle } from "./gatewayOrbShader";
import styles from "./GatewayOrb.module.css";

export interface GatewayOrbProps {
  requestRate?: number;
  hitSignal?: number;
  blockSignal?: number;
  largeSignal?: number;
  size?: number;
  className?: string;
}

interface SpherePoint {
  x: number;
  y: number;
  z: number;
  v: number;
  seed: number;
}

type Rgb = readonly [number, number, number];

const POINT_COUNT = 2200;

function parseCssHexOrFallback(value: string, fallback: Rgb): Rgb {
  const clean = value.trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(clean);
  if (hex) {
    const intVal = Number.parseInt(hex[1], 16);
    return [(intVal >> 16) & 255, (intVal >> 8) & 255, intVal & 255];
  }
  const rgbMatch = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(clean);
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
  }
  return fallback;
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const clamped = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * clamped),
    Math.round(a[1] + (b[1] - a[1]) * clamped),
    Math.round(a[2] + (b[2] - a[2]) * clamped),
  ];
}

function buildFibonacciSphere(count: number): SpherePoint[] {
  const pts: SpherePoint[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i += 1) {
    const y = 1 - (i / (count - 1)) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    pts.push({
      x: Math.cos(theta) * radius,
      y,
      z: Math.sin(theta) * radius,
      v: (y + 1) * 0.5,
      seed: ((i * 9301 + 49297) % 233280) / 233280,
    });
  }
  return pts;
}

function probeWebGlCapability(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const testCanvas = document.createElement("canvas");
    const gl = testCanvas.getContext("webgl");
    return Boolean(gl && typeof gl.createShader === "function");
  } catch {
    return false;
  }
}

export function GatewayOrb({
  requestRate = 0,
  hitSignal = 0,
  blockSignal = 0,
  largeSignal = 0,
  size = 200,
  className,
}: GatewayOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const webglHandleRef = useRef<OrbWebGlHandle | null>(null);
  const reducedMotion = useReducedMotion();
  const visible = useDocumentVisible();
  const budget = useFrameBudget();
  const [inView, setInView] = useState(true);
  const [webglFailed, setWebglFailed] = useState(false);
  const [qualityTier, setQualityTier] = useState<OrbQualityTier>("medium");
  const orbAllowed = useRegisterAnimation("gateway-orb", visible && inView && !reducedMotion, {
    priority: 100,
    heavyCanvas: true,
  });

  const canUseWebGl = useMemo(
    () => !reducedMotion && !webglFailed && probeWebGlCapability(),
    [reducedMotion, webglFailed],
  );

  const points = useMemo(() => buildFibonacciSphere(POINT_COUNT), []);

  const simRef = useRef({
    requestRate,
    phase: 0,
    spin: 0,
    hitPulse: 0,
    blockPulse: 0,
    largePulse: 0,
    tiltX: 0,
    tiltY: 0,
    velX: 0,
    velY: 0,
    targetX: 0,
    targetY: 0,
  });

  simRef.current.requestRate = Math.max(0, requestRate);

  const prevSignalsRef = useRef({
    hitSignal,
    blockSignal,
    largeSignal,
  });

  useEffect(() => {
    const prev = prevSignalsRef.current;
    if (hitSignal > prev.hitSignal) {
      simRef.current.hitPulse = 1;
    }
    if (blockSignal > prev.blockSignal) {
      simRef.current.blockPulse = 1;
    }
    if (largeSignal > prev.largeSignal) {
      simRef.current.largePulse = 1;
    }
    prevSignalsRef.current = { hitSignal, blockSignal, largeSignal };
  }, [hitSignal, blockSignal, largeSignal]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.length > 0) {
          setInView(entries[0].isIntersecting);
        }
      },
      { threshold: 0.05 },
    );
    observer.observe(canvas);
    return () => {
      observer.disconnect();
    };
  }, [canUseWebGl]);

  // Lazy-loaded raw WebGL shader renderer when WebGL & motion are enabled
  useEffect(() => {
    if (!canUseWebGl) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;

    void import("./gatewayOrbShader").then(({ createOrbWebGlShader }) => {
      if (cancelled || !canvasRef.current) return;
      const handle = createOrbWebGlShader(canvasRef.current, {
        size,
        simRef,
        onTierChange: setQualityTier,
        onContextLost: () => {
          webglHandleRef.current = null;
          setWebglFailed(true);
        },
      });
      if (!handle) {
        setWebglFailed(true);
        return;
      }
      webglHandleRef.current = handle;
      if (!visible || !inView) {
        handle.pause();
      }
    });

    return () => {
      cancelled = true;
      webglHandleRef.current?.destroy();
      webglHandleRef.current = null;
    };
  }, [canUseWebGl]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    webglHandleRef.current?.resize(size);
  }, [size]);

  useEffect(() => {
    const handle = webglHandleRef.current;
    if (!handle) return;
    if (budget.qualityTier > 0) {
      handle.setQualityTier(budget.orbTierCap);
    }
    if (
      visible &&
      inView &&
      !reducedMotion &&
      !budget.saveData &&
      orbAllowed &&
      (requestRate > 0.05 || hitSignal > 0 || blockSignal > 0 || largeSignal > 0)
    ) {
      handle.resume();
    } else {
      handle.pause();
    }
  }, [
    visible,
    inView,
    reducedMotion,
    budget.qualityTier,
    budget.orbTierCap,
    budget.saveData,
    orbAllowed,
    requestRate,
    hitSignal,
    blockSignal,
    largeSignal,
  ]);

  // Synchronous Canvas 2D fallback (and static reduced-motion renderer)
  useEffect(() => {
    if (canUseWebGl) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);

    const rootStyle = getComputedStyle(document.documentElement);
    const colViolet = parseCssHexOrFallback(
      rootStyle.getPropertyValue("--color-accent-violet"),
      [124, 92, 255],
    );
    const colMagenta = parseCssHexOrFallback(
      rootStyle.getPropertyValue("--color-accent-magenta"),
      [193, 92, 255],
    );
    const colTeal = parseCssHexOrFallback(
      rootStyle.getPropertyValue("--color-accent-teal"),
      [45, 212, 191],
    );
    const colAmber = parseCssHexOrFallback(
      rootStyle.getPropertyValue("--color-accent-amber"),
      [245, 158, 11],
    );

    const renderFrame = (dt: number) => {
      const sim = simRef.current;
      const rateNorm = Math.min(5, sim.requestRate);
      sim.phase += dt * (1.1 + rateNorm * 0.85);
      sim.spin += dt * (0.18 + rateNorm * 0.08);
      sim.hitPulse = Math.max(0, sim.hitPulse - dt * 1.15);
      sim.blockPulse = Math.max(0, sim.blockPulse - dt * 2.4);
      sim.largePulse = Math.max(0, sim.largePulse - dt * 0.9);

      const springK = 110;
      const damping = 15;
      sim.velX += ((sim.targetX - sim.tiltX) * springK - sim.velX * damping) * dt;
      sim.velY += ((sim.targetY - sim.tiltY) * springK - sim.velY * damping) * dt;
      sim.tiltX += sim.velX * dt;
      sim.tiltY += sim.velY * dt;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const breathScale =
        1 + Math.sin(sim.phase) * (0.032 + rateNorm * 0.008) + sim.largePulse * 0.095;
      const sphereRadius = size * 0.34 * breathScale;

      const glowGrad = ctx.createRadialGradient(cx, cy, sphereRadius * 0.15, cx, cy, size * 0.49);
      const glowCenterColor =
        sim.blockPulse > 0.25 ? colAmber : sim.hitPulse > 0.2 ? colTeal : colViolet;
      glowGrad.addColorStop(
        0,
        `rgba(${glowCenterColor[0]}, ${glowCenterColor[1]}, ${glowCenterColor[2]}, ${0.26 + sim.largePulse * 0.2})`,
      );
      glowGrad.addColorStop(
        0.55,
        `rgba(${colMagenta[0]}, ${colMagenta[1]}, ${colMagenta[2]}, 0.14)`,
      );
      glowGrad.addColorStop(1, "rgba(7, 5, 15, 0)");
      ctx.fillStyle = glowGrad;
      ctx.fillRect(0, 0, size, size);

      const cosY = Math.cos(sim.spin + sim.tiltX);
      const sinY = Math.sin(sim.spin + sim.tiltX);
      const cosX = Math.cos(sim.tiltY + 0.18);
      const sinX = Math.sin(sim.tiltY + 0.18);
      const rippleY = 1 - (1 - sim.hitPulse) * 2;

      for (let i = 0; i < points.length; i += 1) {
        const pt = points[i];
        const rx = pt.x * cosY - pt.z * sinY;
        const rz0 = pt.x * sinY + pt.z * cosY;
        const ry = pt.y * cosX - rz0 * sinX;
        const rz = pt.y * sinX + rz0 * cosX;

        const rippleBand =
          sim.hitPulse > 0.01 ? Math.max(0, 1 - Math.abs(pt.y - rippleY) * 3.4) * sim.hitPulse : 0;
        const blockSpark =
          sim.blockPulse > 0.02 && pt.seed > 0.62 ? sim.blockPulse * (0.6 + pt.seed * 0.4) : 0;
        const expand = 1 + rippleBand * 0.075;

        const persp = 2.6 / (2.6 - rz);
        const sx = cx + rx * sphereRadius * expand * persp;
        const sy = cy + ry * sphereRadius * expand * persp;

        const depthAlpha = 0.2 + (rz + 1) * 0.5 * 0.72;
        const baseColor =
          pt.v < 0.5
            ? mixRgb(colViolet, colMagenta, pt.v * 2)
            : mixRgb(colMagenta, colTeal, (pt.v - 0.5) * 2);

        let color = baseColor;
        if (rippleBand > 0.05) {
          color = mixRgb(color, colTeal, Math.min(1, rippleBand * 1.2));
        }
        if (blockSpark > 0.05) {
          color = mixRgb(color, colAmber, Math.min(1, blockSpark));
        }
        if (sim.largePulse > 0.05) {
          color = mixRgb(color, colViolet, sim.largePulse * 0.45);
        }

        const dotSize = (rz > 0 ? 1.9 : 1.25) + rippleBand * 0.9 + sim.largePulse * 0.45;
        ctx.fillStyle = `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${Math.min(1, depthAlpha + rippleBand * 0.25).toFixed(3)})`;
        ctx.fillRect(sx - dotSize * 0.5, sy - dotSize * 0.5, dotSize, dotSize);
      }

      ctx.restore();
    };

    if (reducedMotion || !visible || !inView) {
      renderFrame(0);
      return;
    }

    renderFrame(0);
    const shouldAnimate = requestRate > 0.05 || hitSignal > 0 || blockSignal > 0 || largeSignal > 0;
    if (!shouldAnimate) {
      return;
    }

    const unsub = motionClock.subscribe({
      id: "gateway-orb-canvas2d",
      phase: "render",
      priority: 90,
      tick: (dt) => {
        const sim = simRef.current;
        const active =
          sim.requestRate > 0.05 ||
          sim.hitPulse > 0.02 ||
          sim.blockPulse > 0.02 ||
          sim.largePulse > 0.02 ||
          Math.abs(sim.targetX - sim.tiltX) > 0.004 ||
          Math.abs(sim.targetY - sim.tiltY) > 0.004;
        if (!active) {
          return false;
        }
        renderFrame(dt);
        return true;
      },
    });
    return () => {
      unsub();
    };
  }, [
    canUseWebGl,
    inView,
    points,
    reducedMotion,
    size,
    visible,
    requestRate,
    hitSignal,
    blockSignal,
    largeSignal,
  ]);

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const nx = ((event.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
    const ny = ((event.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
    simRef.current.targetX = Math.max(-0.42, Math.min(0.42, nx * 0.38));
    simRef.current.targetY = Math.max(-0.42, Math.min(0.42, -ny * 0.34));
    if (visible && inView && !reducedMotion && !budget.saveData && orbAllowed) {
      webglHandleRef.current?.resume();
    }
  };

  const resetPointer = () => {
    simRef.current.targetX = 0;
    simRef.current.targetY = 0;
    if (visible && inView && !reducedMotion && !budget.saveData && orbAllowed) {
      webglHandleRef.current?.resume();
    }
  };

  const rateText = requestRate > 0 ? `${requestRate.toFixed(1)} requests per second` : "idle";

  return (
    <div
      className={[styles.shell, className ?? ""].filter(Boolean).join(" ")}
      onPointerCancel={resetPointer}
      onPointerLeave={resetPointer}
      onPointerMove={handlePointerMove}
    >
      <canvas
        aria-label={`Oriel gateway orb, recent traffic ${rateText}`}
        className={styles.canvas}
        data-orb-renderer={canUseWebGl ? "webgl" : "canvas2d"}
        data-orb-tier={canUseWebGl ? qualityTier : "static"}
        data-testid="gateway-orb"
        key={canUseWebGl ? "webgl" : "2d"}
        ref={canvasRef}
        role="img"
      />
    </div>
  );
}
