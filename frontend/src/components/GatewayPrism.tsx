import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useFrameBudget, useRegisterAnimation } from "../lib/frameBudget";
import { motionClock } from "../lib/motionClock";
import { DEFAULT_SPRING_PRESETS, stepSpringValue } from "../lib/motionLanguage";
import { useActiveMoodTheme } from "../lib/moodStore";
import { useDocumentVisible } from "../lib/useDocumentVisible";
import { useReducedMotion } from "../lib/useMediaQuery";
import {
  createPrismController,
  type PrismControllerHandle,
  type PrismFrameUniforms,
  type PrismQualityTier,
} from "./prismShader";
import styles from "./GatewayPrism.module.css";

export interface GatewayPrismProps {
  requestRate?: number;
  cacheShare?: number;
  smallShare?: number;
  largeShare?: number;
  hitSignal?: number;
  blockSignal?: number;
  errorSignal?: number;
  largeSignal?: number;
  assemble?: boolean;
  width?: number;
  height?: number;
  className?: string;
}

const CANONICAL_ROT_X = 0.22;
const CANONICAL_ROT_Y = -0.34;
const RETURN_DELAY_MS = 3000;

function PrismStaticFallback({
  uid,
  cacheShare,
  smallShare,
  largeShare,
  blockActive,
  errorActive,
}: {
  uid: string;
  cacheShare: number;
  smallShare: number;
  largeShare: number;
  blockActive: boolean;
  errorActive: boolean;
}) {
  const beamInOp = (errorActive ? 0.45 : 0.85).toFixed(2);
  const cWidth = (1.5 + cacheShare * 3.5).toFixed(2);
  const sWidth = (1.4 + smallShare * 3.2).toFixed(2);
  const lWidth = (1.4 + largeShare * 3.2).toFixed(2);

  return (
    <svg aria-hidden="true" className={styles.fallbackSvg} fill="none" viewBox="0 0 260 176">
      <defs>
        <linearGradient id={`prism-facet-${uid}`} x1="0" x2="1" y1="0" y2="1">
          <stop offset="0%" stopColor="var(--color-accent-teal)" stopOpacity="0.34" />
          <stop offset="50%" stopColor="var(--color-accent-violet)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--color-bg-surface)" stopOpacity="0.88" />
        </linearGradient>
        <radialGradient id={`prism-glow-${uid}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--color-accent-violet)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--color-bg-surface)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect fill="var(--color-bg-surface)" height="176" width="260" x="0" y="0" />
      <circle cx="130" cy="88" fill={`url(#prism-glow-${uid})`} r="78" />
      {/* Incoming prompt beam */}
      <line
        stroke={blockActive ? "var(--color-status-guard)" : "var(--color-text-primary)"}
        strokeLinecap="round"
        strokeOpacity={beamInOp}
        strokeWidth="2.5"
        x1="12"
        x2="96"
        y1="88"
        y2="88"
      />
      {/* Three outgoing tier dispersion beams */}
      <line
        stroke="var(--color-tier-cache)"
        strokeLinecap="round"
        strokeOpacity="0.88"
        strokeWidth={cWidth}
        x1="158"
        x2="248"
        y1="82"
        y2="42"
      />
      <line
        stroke="var(--color-tier-small)"
        strokeLinecap="round"
        strokeOpacity="0.85"
        strokeWidth={sWidth}
        x1="162"
        x2="248"
        y1="88"
        y2="88"
      />
      <line
        stroke="var(--color-tier-large)"
        strokeLinecap="round"
        strokeOpacity="0.82"
        strokeWidth={lWidth}
        x1="158"
        x2="248"
        y1="94"
        y2="134"
      />
      {/* Asymmetric faceted crystal prism */}
      <polygon
        fill={`url(#prism-facet-${uid})`}
        points="132,26 164,64 156,114 128,150 94,110 98,60"
        stroke="rgba(244,240,255,0.45)"
        strokeLinejoin="round"
        strokeWidth="1.2"
      />
      <polyline
        points="132,26 122,88 128,150"
        stroke="rgba(45,212,191,0.45)"
        strokeLinejoin="round"
        strokeWidth="1"
      />
      <line stroke="rgba(244,240,255,0.32)" strokeWidth="1" x1="98" x2="164" y1="60" y2="64" />
      <line stroke="rgba(244,240,255,0.28)" strokeWidth="1" x1="94" x2="156" y1="110" y2="114" />
    </svg>
  );
}

/**
 * Interactive refractive glass crystal hero visual driven by live gateway routing telemetry.
 * Shares FrameBudget & MotionClock, offloads WebGL to OffscreenCanvas Worker where supported,
 * and falls back cleanly to static crisp SVG under reduced/off motion or context loss.
 */
export function GatewayPrism({
  requestRate = 0,
  cacheShare = 0.5,
  smallShare = 0.3,
  largeShare = 0.2,
  hitSignal = 0,
  blockSignal = 0,
  errorSignal = 0,
  largeSignal = 0,
  assemble = false,
  width = 256,
  height = 172,
  className,
}: GatewayPrismProps) {
  const uid = useId().replace(/:/g, "");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<PrismControllerHandle | null>(null);

  const visible = useDocumentVisible();
  const reducedMotion = useReducedMotion();
  const activeTheme = useActiveMoodTheme();
  const budget = useFrameBudget();
  const [inView, setInView] = useState(true);
  const [contextLost, setContextLost] = useState(false);
  const [glFailed, setGlFailed] = useState(false);
  const [qualityTier, setQualityTier] = useState<PrismQualityTier>("high");
  const [rendererMode, setRendererMode] = useState<"webgl" | "static">("webgl");

  const physRef = useRef({
    rotX: CANONICAL_ROT_X,
    velX: 0,
    rotY: CANONICAL_ROT_Y,
    velY: 0,
    targetX: CANONICAL_ROT_X,
    targetY: CANONICAL_ROT_Y,
    rate: requestRate,
    rateVel: 0,
    cache: cacheShare,
    cacheVel: 0,
    small: smallShare,
    smallVel: 0,
    large: largeShare,
    largeVel: 0,
    hitPulse: 0,
    blockPulse: 0,
    errorPulse: 0,
    largePulse: 0,
    assemble: assemble ? 1 : 0,
    assembleVel: 0,
    dragging: false,
    lastInteractionMs: 0,
    hoverTiltActive: false,
    timeSec: 0,
    lastPointerX: 0,
    lastPointerY: 0,
    lastDragTs: 0,
  });

  const targetRef = useRef({ requestRate, cacheShare, smallShare, largeShare });
  targetRef.current = { requestRate, cacheShare, smallShare, largeShare };

  const prevSignalsRef = useRef({
    hit: hitSignal,
    block: blockSignal,
    error: errorSignal,
    large: largeSignal,
  });
  const [wakeSeq, setWakeSeq] = useState(0);

  useEffect(() => {
    const prev = prevSignalsRef.current;
    const p = physRef.current;
    let changed = false;
    if (hitSignal !== prev.hit) {
      p.hitPulse = 1;
      changed = true;
    }
    if (blockSignal !== prev.block) {
      p.blockPulse = 1;
      changed = true;
    }
    if (errorSignal !== prev.error) {
      p.errorPulse = 1;
      changed = true;
    }
    if (largeSignal !== prev.large) {
      p.largePulse = 1;
      changed = true;
    }
    prevSignalsRef.current = {
      hit: hitSignal,
      block: blockSignal,
      error: errorSignal,
      large: largeSignal,
    };
    if (changed) setWakeSeq((s) => s + 1);
  }, [hitSignal, blockSignal, errorSignal, largeSignal]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        setInView(entries[0]?.isIntersecting ?? true);
      },
      { threshold: 0.05 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
    };
  }, []);

  const prismAllowed = useRegisterAnimation("gateway-prism", visible && inView && !reducedMotion, {
    priority: 100,
    heavyCanvas: true,
  });

  const showStaticFallback = reducedMotion || budget.saveData || glFailed || contextLost;

  // Initialize / dispose WebGL controller cleanly
  useEffect(() => {
    if (reducedMotion || budget.saveData) {
      controllerRef.current?.destroy();
      controllerRef.current = null;
      setRendererMode("static");
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    const p = physRef.current;
    const initUniforms: PrismFrameUniforms = {
      timeSec: p.timeSec,
      rotX: p.rotX,
      rotY: p.rotY,
      requestRate: p.rate,
      cacheShare: p.cache,
      smallShare: p.small,
      largeShare: p.large,
      hitPulse: p.hitPulse,
      blockPulse: p.blockPulse,
      errorPulse: p.errorPulse,
      largePulse: p.largePulse,
      assemble: p.assemble,
    };

    const handle = createPrismController(canvas, {
      logicalWidth: width,
      logicalHeight: height,
      dprScale: budget.adaptiveDprScale,
      tierCap: budget.orbTierCap,
      initialUniforms: initUniforms,
      onTierChange: setQualityTier,
      onContextLost: () => {
        setContextLost(true);
        setRendererMode("static");
      },
      onContextRestored: () => {
        setContextLost(false);
        setRendererMode("webgl");
      },
      onFrameMeasured: (ms) => {
        canvas.dataset.lastFrameMs = ms.toFixed(2);
      },
    });

    if (!handle) {
      setGlFailed(true);
      setRendererMode("static");
      return;
    }

    controllerRef.current = handle;
    setGlFailed(false);
    setContextLost(false);
    setQualityTier(handle.getQualityTier());
    setRendererMode("webgl");

    return () => {
      handle.destroy();
      controllerRef.current = null;
    };
    // Mounts WebGL pipeline once per motion/reduced preference switch cleanly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reducedMotion, budget.saveData]);

  // Adapt quality tier, DPR resolution, and mood palette without jumps
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl || showStaticFallback) return;
    ctrl.setQualityTier(budget.orbTierCap);
    const p = physRef.current;
    const uniforms: PrismFrameUniforms = {
      timeSec: p.timeSec,
      rotX: p.rotX,
      rotY: p.rotY,
      requestRate: p.rate,
      cacheShare: p.cache,
      smallShare: p.small,
      largeShare: p.large,
      hitPulse: p.hitPulse,
      blockPulse: p.blockPulse,
      errorPulse: p.errorPulse,
      largePulse: p.largePulse,
      assemble: p.assemble,
    };
    ctrl.resize(width, height, budget.adaptiveDprScale, uniforms);
    ctrl.refreshColors(uniforms);
  }, [width, height, budget.adaptiveDprScale, budget.orbTierCap, activeTheme, showStaticFallback]);

  // Drive physics & rendering via central MotionClock only while active
  useEffect(() => {
    if (showStaticFallback || !visible || !inView || !prismAllowed) {
      return;
    }

    const ctrl = controllerRef.current;
    if (!ctrl) return;

    const unsub = motionClock.subscribe({
      id: "gateway-prism",
      phase: "render",
      priority: 100,
      tick: (dtSec, nowMs) => {
        const p = physRef.current;
        const tgt = targetRef.current;

        // Critically damped numeric interpolation for tier shares & rate
        const numSpec = DEFAULT_SPRING_PRESETS.number;
        const rStep = stepSpringValue(
          { value: p.rate, velocity: p.rateVel },
          tgt.requestRate,
          numSpec,
          dtSec,
        );
        p.rate = rStep.value;
        p.rateVel = rStep.velocity;

        const cStep = stepSpringValue(
          { value: p.cache, velocity: p.cacheVel },
          tgt.cacheShare,
          numSpec,
          dtSec,
        );
        p.cache = cStep.value;
        p.cacheVel = cStep.velocity;

        const sStep = stepSpringValue(
          { value: p.small, velocity: p.smallVel },
          tgt.smallShare,
          numSpec,
          dtSec,
        );
        p.small = sStep.value;
        p.smallVel = sStep.velocity;

        const lStep = stepSpringValue(
          { value: p.large, velocity: p.largeVel },
          tgt.largeShare,
          numSpec,
          dtSec,
        );
        p.large = lStep.value;
        p.largeVel = lStep.velocity;

        // Decay optical reaction pulses smoothly
        p.hitPulse = Math.max(0, p.hitPulse - dtSec * 1.45);
        p.blockPulse = Math.max(0, p.blockPulse - dtSec * 2.1);
        p.errorPulse = Math.max(0, p.errorPulse - dtSec * 1.8);
        p.largePulse = Math.max(0, p.largePulse - dtSec * 1.4);

        if (p.assemble > 0.001 || Math.abs(p.assembleVel) > 0.001) {
          const aStep = stepSpringValue(
            { value: p.assemble, velocity: p.assembleVel },
            0,
            DEFAULT_SPRING_PRESETS.soft,
            dtSec,
          );
          p.assemble = Math.max(0, aStep.value);
          p.assembleVel = aStep.velocity;
        } else {
          p.assemble = 0;
          p.assembleVel = 0;
        }

        const sinceTouch = nowMs - p.lastInteractionMs;
        if (!p.dragging) {
          if (p.hoverTiltActive) {
            // Soft spring toward hover pointer
            const rx = stepSpringValue(
              { value: p.rotX, velocity: p.velX },
              p.targetX,
              DEFAULT_SPRING_PRESETS.soft,
              dtSec,
            );
            const ry = stepSpringValue(
              { value: p.rotY, velocity: p.velY },
              p.targetY,
              DEFAULT_SPRING_PRESETS.soft,
              dtSec,
            );
            p.rotX = rx.value;
            p.velX = rx.velocity;
            p.rotY = ry.value;
            p.velY = ry.velocity;
          } else if (p.lastInteractionMs > 0 && sinceTouch < RETURN_DELAY_MS) {
            // Free inertial glide with gentle fluid damping for up to 3 s after drag/nudge
            p.rotX += p.velX * dtSec;
            p.rotY += p.velY * dtSec;
            const damp = Math.exp(-3.4 * dtSec);
            p.velX *= damp;
            p.velY *= damp;
          } else {
            // Return smoothly via soft spring to canonical optical rest (+ slow rotation proportional to rate)
            const rateDrift =
              p.rate > 0.08 ? Math.sin(p.timeSec * (0.45 + Math.min(2, p.rate) * 0.25)) * 0.08 : 0;
            const rx = stepSpringValue(
              { value: p.rotX, velocity: p.velX },
              CANONICAL_ROT_X,
              DEFAULT_SPRING_PRESETS.soft,
              dtSec,
            );
            const ry = stepSpringValue(
              { value: p.rotY, velocity: p.velY },
              CANONICAL_ROT_Y + rateDrift,
              DEFAULT_SPRING_PRESETS.soft,
              dtSec,
            );
            p.rotX = rx.value;
            p.velX = rx.velocity;
            p.rotY = ry.value;
            p.velY = ry.velocity;
          }
        }

        if (p.rate > 0.05 || p.hitPulse > 0.01) {
          p.timeSec += dtSec * (0.8 + Math.min(2.2, p.rate * 0.25));
        }

        ctrl.draw({
          timeSec: p.timeSec,
          rotX: p.rotX,
          rotY: p.rotY,
          requestRate: p.rate,
          cacheShare: p.cache,
          smallShare: p.small,
          largeShare: p.large,
          hitPulse: p.hitPulse,
          blockPulse: p.blockPulse,
          errorPulse: p.errorPulse,
          largePulse: p.largePulse,
          assemble: p.assemble,
        });

        const settled =
          !p.dragging &&
          !p.hoverTiltActive &&
          p.rate <= 0.05 &&
          p.assemble <= 0.002 &&
          p.hitPulse <= 0.01 &&
          p.blockPulse <= 0.01 &&
          p.errorPulse <= 0.01 &&
          p.largePulse <= 0.01 &&
          (p.lastInteractionMs === 0 || sinceTouch >= RETURN_DELAY_MS) &&
          Math.abs(p.rotX - CANONICAL_ROT_X) < 0.002 &&
          Math.abs(p.rotY - CANONICAL_ROT_Y) < 0.002 &&
          Math.abs(p.velX) < 0.005 &&
          Math.abs(p.velY) < 0.005 &&
          Math.abs(p.cache - tgt.cacheShare) < 0.002 &&
          Math.abs(p.small - tgt.smallShare) < 0.002 &&
          Math.abs(p.large - tgt.largeShare) < 0.002;

        return !settled;
      },
    });

    return () => {
      unsub();
    };
  }, [
    showStaticFallback,
    visible,
    inView,
    prismAllowed,
    requestRate,
    cacheShare,
    smallShare,
    largeShare,
    wakeSeq,
  ]);

  const handlePointerDown = (ev: PointerEvent<HTMLDivElement>) => {
    if (showStaticFallback) return;
    ev.currentTarget.setPointerCapture?.(ev.pointerId);
    const p = physRef.current;
    p.dragging = true;
    p.lastPointerX = ev.clientX;
    p.lastPointerY = ev.clientY;
    p.lastDragTs = performance.now();
    p.lastInteractionMs = p.lastDragTs;
    setWakeSeq((s) => s + 1);
  };

  const handlePointerMove = (ev: PointerEvent<HTMLDivElement>) => {
    if (showStaticFallback) return;
    const p = physRef.current;
    const now = performance.now();
    if (p.dragging) {
      const dx = ev.clientX - p.lastPointerX;
      const dy = ev.clientY - p.lastPointerY;
      const dt = Math.max(0.004, (now - p.lastDragTs) / 1000);
      p.rotY += dx * 0.011;
      p.rotX = Math.max(-1.1, Math.min(1.1, p.rotX + dy * 0.011));
      p.velY = (dx * 0.011) / dt;
      p.velX = (dy * 0.011) / dt;
      p.lastPointerX = ev.clientX;
      p.lastPointerY = ev.clientY;
      p.lastDragTs = now;
      p.lastInteractionMs = now;
      return;
    }

    if (ev.pointerType !== "touch") {
      const rect = ev.currentTarget.getBoundingClientRect();
      const nx = ((ev.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
      const ny = ((ev.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
      p.hoverTiltActive = true;
      p.targetY = CANONICAL_ROT_Y + Math.max(-0.35, Math.min(0.35, nx * 0.34));
      p.targetX = CANONICAL_ROT_X + Math.max(-0.3, Math.min(0.3, -ny * 0.28));
      setWakeSeq((s) => s + 1);
    }
  };

  const handlePointerUpOrCancel = () => {
    const p = physRef.current;
    if (p.dragging) {
      p.dragging = false;
      p.lastInteractionMs = performance.now();
      setWakeSeq((s) => s + 1);
    }
  };

  const handlePointerLeave = () => {
    const p = physRef.current;
    p.hoverTiltActive = false;
    if (!p.dragging) {
      p.lastInteractionMs = 0;
    }
    p.targetX = CANONICAL_ROT_X;
    p.targetY = CANONICAL_ROT_Y;
    setWakeSeq((s) => s + 1);
  };

  const handleKeyDown = (ev: KeyboardEvent<HTMLDivElement>) => {
    const p = physRef.current;
    if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      p.velY -= 1.1;
      p.lastInteractionMs = performance.now();
      setWakeSeq((s) => s + 1);
    } else if (ev.key === "ArrowRight") {
      ev.preventDefault();
      p.velY += 1.1;
      p.lastInteractionMs = performance.now();
      setWakeSeq((s) => s + 1);
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      p.velX -= 0.9;
      p.lastInteractionMs = performance.now();
      setWakeSeq((s) => s + 1);
    } else if (ev.key === "ArrowDown") {
      ev.preventDefault();
      p.velX += 0.9;
      p.lastInteractionMs = performance.now();
      setWakeSeq((s) => s + 1);
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      p.lastInteractionMs = 0;
      p.hoverTiltActive = false;
      p.targetX = CANONICAL_ROT_X;
      p.targetY = CANONICAL_ROT_Y;
      p.rotX = CANONICAL_ROT_X;
      p.rotY = CANONICAL_ROT_Y;
      p.velX = 0;
      p.velY = 0;
      setWakeSeq((s) => s + 1);
    }
  };

  const summaryLabel = useMemo(() => {
    const rateTxt = requestRate > 0.05 ? `${requestRate.toFixed(1)} req/s` : "idle";
    return `Oriel crystal prism (${rateTxt}): ${Math.round(cacheShare * 100)}% cache, ${Math.round(smallShare * 100)}% small, ${Math.round(largeShare * 100)}% large. Use arrow keys to rotate or Escape to reset.`;
  }, [requestRate, cacheShare, smallShare, largeShare]);

  return (
    <div className={[styles.wrapper, className ?? ""].filter(Boolean).join(" ")}>
      <div
        aria-label={summaryLabel}
        aria-roledescription="interactive 3D prism"
        className={styles.stage}
        data-prism-renderer={rendererMode}
        data-prism-tier={qualityTier}
        data-testid="gateway-prism"
        onKeyDown={handleKeyDown}
        onPointerCancel={handlePointerUpOrCancel}
        onPointerDown={handlePointerDown}
        onPointerLeave={handlePointerLeave}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        ref={stageRef}
        role="region"
        style={{ width: "100%", maxWidth: width, height }}
        tabIndex={0}
      >
        <canvas
          aria-hidden="true"
          className={showStaticFallback ? styles.canvasHidden : styles.canvas}
          data-testid="gateway-prism-canvas"
          ref={canvasRef}
        />
        {showStaticFallback && (
          <PrismStaticFallback
            blockActive={blockSignal > 0 && requestRate > 0}
            cacheShare={cacheShare}
            errorActive={errorSignal > 0 && requestRate > 0}
            largeShare={largeShare}
            smallShare={smallShare}
            uid={uid}
          />
        )}
      </div>
      <span className={styles.caption}>
        {Math.round(cacheShare * 100)}% cache · {Math.round(smallShare * 100)}% small ·{" "}
        {Math.round(largeShare * 100)}% large
      </span>
    </div>
  );
}
