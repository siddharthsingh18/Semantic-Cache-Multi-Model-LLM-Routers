import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useFrameBudget, useRegisterAnimation } from "../lib/frameBudget";
import { useActiveMoodTheme } from "../lib/moodStore";
import { motionClock } from "../lib/motionClock";
import { useMotionMode } from "../lib/motionStore";
import {
  applyOrbDragDelta,
  computeHoverTiltQuat,
  computeReleaseSpinVelocity,
  type DragSample,
  handleOrbKeyAction,
  tryTapRipple,
} from "../lib/orbInteractions";
import { ORB_EVENT_LABELS, type OrbEventType, type OrbSignalEvent } from "../lib/orbSignalsCore";
import {
  type OrbPreset,
  type OrbQualityTier,
  QUAT_IDENTITY,
  selectOrbQualityTier,
  type Vec3,
} from "../lib/orbMath";
import { createInitialOrbSim, stepOrbSimulation, triggerOrbSimEvent } from "../lib/orbSimulation";
import { useDocumentVisible } from "../lib/useDocumentVisible";
import { useReducedMotion } from "../lib/useMediaQuery";
import {
  captureStaticOrbImage,
  createOrbController,
  type OrbControllerHandle,
  parseCssToUnitRgb,
  readOrbPaletteFromTokens,
} from "./orbController";
import type { OrbPaletteUniforms } from "./orbRenderer";
import defaultPresetJson from "./orbPreset.json";
import { drawStaticOrb2DFallback } from "./orbStaticFallback";
import styles from "./GatewayOrb.module.css";

const BASE_PRESET = defaultPresetJson as OrbPreset;

export interface GatewayOrbProps {
  requestRate?: number;
  hitRate?: number;
  shimmerLoad?: number;
  events?: readonly OrbSignalEvent[];
  latestLabel?: string;
  hitSignal?: number;
  blockSignal?: number;
  largeSignal?: number;
  errorSignal?: number;
  preset?: Partial<OrbPreset>;
  size?: number;
  className?: string;
  onTap?: (surfacePoint: Vec3) => void;
  onFrameStats?: (stats: { frameMs: number; tier: OrbQualityTier; workerBacked: boolean }) => void;
}

function mergePreset(override?: Partial<OrbPreset>): OrbPreset {
  if (!override) return BASE_PRESET;
  return {
    ...BASE_PRESET,
    ...override,
    palette: { ...BASE_PRESET.palette, ...override.palette },
  };
}

function resolvePalette(
  presetPalette: OrbPreset["palette"],
  hasCustomPalette: boolean,
): OrbPaletteUniforms {
  if (!hasCustomPalette) return readOrbPaletteFromTokens(presetPalette);
  return {
    violet: parseCssToUnitRgb(presetPalette.violet, [0.486, 0.361, 1]),
    magenta: parseCssToUnitRgb(presetPalette.magenta, [0.757, 0.361, 1]),
    teal: parseCssToUnitRgb(presetPalette.teal, [0.176, 0.831, 0.749]),
    indigo: parseCssToUnitRgb(presetPalette.indigo, [0.357, 0.424, 1]),
    amber: parseCssToUnitRgb(presetPalette.amber, [0.984, 0.749, 0.141]),
  };
}

export function GatewayOrb({
  requestRate = 0,
  hitRate = 0,
  shimmerLoad = 0,
  events = [],
  latestLabel = "",
  hitSignal = 0,
  blockSignal = 0,
  largeSignal = 0,
  errorSignal = 0,
  preset: presetOverride,
  size = 220,
  className,
  onTap,
  onFrameStats,
}: GatewayOrbProps) {
  const preset = useMemo(() => mergePreset(presetOverride), [presetOverride]);
  const hasCustomPalette = Boolean(presetOverride?.palette);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<OrbControllerHandle | null>(null);
  const activeTierRef = useRef<OrbQualityTier>(
    preset.tierOverride === "auto" ? selectOrbQualityTier() : preset.tierOverride,
  );
  const gpuRendererRef = useRef<string | null>(null);
  const lastFrameAttrRef = useRef<number>(-1);
  const [activeTier, setActiveTier] = useState<OrbQualityTier>(activeTierRef.current);
  const [rendererKind, setRendererKind] = useState<"webgl2" | "webgl2-worker">("webgl2");
  const [workerAttemptIdx, setWorkerAttemptIdx] = useState(0);
  const workerBlockedRef = useRef(false);
  const [webglLost, setWebglLost] = useState(false);
  const [staticImgSrc, setStaticImgSrc] = useState<string | null>(null);
  const [inView, setInView] = useState(true);
  const [scalarStatus, setScalarStatus] = useState<{ label: string; tone: OrbEventType | "idle" }>({
    label: "",
    tone: "idle",
  });

  const visible = useDocumentVisible();
  const osReduced = useReducedMotion();
  const motionMode = useMotionMode();
  const budget = useFrameBudget();
  const moodTheme = useActiveMoodTheme();

  const isReducedOrOff = osReduced || motionMode !== "full" || budget.saveData;
  const isStatic = isReducedOrOff || webglLost;
  const allowMotion = visible && inView && !isStatic;
  const orbAllowed = useRegisterAnimation("gateway-orb", allowMotion, {
    priority: 100,
    heavyCanvas: true,
  });

  const palette = useMemo(
    () => resolvePalette(preset.palette, hasCustomPalette),
    // moodTheme updates CSS tokens dynamically
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preset.palette, hasCustomPalette, moodTheme],
  );

  const baseDpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
  const scaledDpr = Math.max(0.6, Math.min(1.0, budget.adaptiveDprScale));
  const pixelSize = Math.max(64, Math.round(size * baseDpr * scaledDpr));

  const simInputsRef = useRef({
    requestRate,
    hitRate,
    shimmerLoad,
    idleBreathRate: preset.breathRate,
    idleNoiseSpeed: preset.noiseSpeed,
    noiseScale: preset.noiseScale,
    wobble: preset.wobble,
    pointSize: preset.pointSize,
    dprScale: baseDpr * scaledDpr,
    bloom: preset.bloom,
    rippleSpeed: preset.rippleSpeed,
    rippleWidth: preset.rippleWidth,
    rippleLife: preset.rippleLife,
    rimStrength: preset.rimStrength,
    palette,
  });
  simInputsRef.current = {
    requestRate,
    hitRate,
    shimmerLoad,
    idleBreathRate: preset.breathRate,
    idleNoiseSpeed: preset.noiseSpeed,
    noiseScale: preset.noiseScale,
    wobble: preset.wobble,
    pointSize: preset.pointSize,
    dprScale: baseDpr * scaledDpr,
    bloom: preset.bloom,
    rippleSpeed: preset.rippleSpeed,
    rippleWidth: preset.rippleWidth,
    rippleLife: preset.rippleLife,
    rimStrength: preset.rimStrength,
    palette,
  };

  const simRef = useRef(createInitialOrbSim(simInputsRef.current));
  const lastEventIdRef = useRef(0);
  const prevScalarRef = useRef({ hitSignal, blockSignal, largeSignal, errorSignal });
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    downX: number;
    downY: number;
    lastX: number;
    lastY: number;
    downTimeMs: number;
    movedPx: number;
    samples: DragSample[];
  }>({
    active: false,
    pointerId: -1,
    downX: 0,
    downY: 0,
    lastX: 0,
    lastY: 0,
    downTimeMs: 0,
    movedPx: 0,
    samples: [],
  });

  // React to typed events array
  useEffect(() => {
    for (const ev of events) {
      if (ev.id > lastEventIdRef.current) {
        lastEventIdRef.current = ev.id;
        triggerOrbSimEvent(simRef.current, ev.type);
      }
    }
  }, [events]);

  // React to scalar increment props (`hitSignal`, `blockSignal`, `largeSignal`, `errorSignal`)
  useEffect(() => {
    const prev = prevScalarRef.current;
    let triggered: OrbEventType | null = null;
    if (hitSignal > prev.hitSignal) {
      triggerOrbSimEvent(simRef.current, "cache_hit");
      triggered = "cache_hit";
    }
    if (blockSignal > prev.blockSignal) {
      triggerOrbSimEvent(simRef.current, "guard_block");
      triggered = "guard_block";
    }
    if (largeSignal > prev.largeSignal) {
      triggerOrbSimEvent(simRef.current, "large_call");
      triggered = "large_call";
    }
    if (errorSignal > prev.errorSignal) {
      triggerOrbSimEvent(simRef.current, "error");
      triggered = "error";
    }
    prevScalarRef.current = { hitSignal, blockSignal, largeSignal, errorSignal };
    if (!triggered) return undefined;
    setScalarStatus({ label: ORB_EVENT_LABELS[triggered], tone: triggered });
    const id = window.setTimeout(() => setScalarStatus({ label: "", tone: "idle" }), 1500);
    return () => window.clearTimeout(id);
  }, [hitSignal, blockSignal, largeSignal, errorSignal]);

  // Observe viewport visibility
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof IntersectionObserver === "undefined") return undefined;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.length > 0) setInView(entries[0].isIntersecting);
      },
      { threshold: 0.05 },
    );
    obs.observe(stage);
    return () => obs.disconnect();
  }, []);

  // Live WebGL2 Worker / Main-thread pipeline lifecycle
  useEffect(() => {
    if (isStatic) return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    canvas.width = pixelSize;
    canvas.height = pixelSize;

    const desiredTier =
      preset.tierOverride !== "auto"
        ? preset.tierOverride
        : budget.qualityTier > 0
          ? budget.orbTierCap
          : selectOrbQualityTier({ saveData: budget.saveData });

    const initialUniforms = stepOrbSimulation(simRef.current, simInputsRef.current, 0.016);
    const handle = createOrbController(canvas, {
      widthPx: pixelSize,
      heightPx: pixelSize,
      initialTier: desiredTier,
      tierOverride: preset.tierOverride,
      saveData: budget.saveData,
      preferWorker: !workerBlockedRef.current,
      initialUniforms,
      onGpuDetected: (gpu) => {
        gpuRendererRef.current = gpu;
      },
      onTierChange: (tier) => {
        activeTierRef.current = tier;
        setActiveTier(tier);
      },
      onFrameTime: (ms) => {
        if (Math.abs(ms - lastFrameAttrRef.current) >= 0.2 || lastFrameAttrRef.current < 0) {
          lastFrameAttrRef.current = ms;
          canvas.dataset.lastFrameMs = ms.toFixed(2);
        }
        onFrameStats?.({
          frameMs: ms,
          tier: activeTierRef.current,
          workerBacked: Boolean(handle?.isWorkerBacked()),
        });
      },
      onContextLost: () => setWebglLost(true),
      onContextRestored: () => setWebglLost(false),
      onWorkerFallback: () => {
        workerBlockedRef.current = true;
        setWorkerAttemptIdx((n) => n + 1);
      },
    });

    if (!handle) {
      setWebglLost(true);
      return undefined;
    }
    controllerRef.current = handle;
    setRendererKind(handle.isWorkerBacked() ? "webgl2-worker" : "webgl2");
    return () => {
      handle.destroy();
      controllerRef.current = null;
    };
    // Intentionally boot WebGL context once per canvas key / static switch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStatic, workerAttemptIdx]);

  // Dynamic DPR resize + quality tier adaptation (300 ms cross-fade)
  useEffect(() => {
    const handle = controllerRef.current;
    if (!handle || isStatic) return;
    const u = stepOrbSimulation(simRef.current, simInputsRef.current, 0.001);
    handle.resize(pixelSize, pixelSize, u);
  }, [pixelSize, isStatic]);

  useEffect(() => {
    const handle = controllerRef.current;
    if (!handle || isStatic) return;
    if (preset.tierOverride !== "auto") {
      handle.setQualityTier(preset.tierOverride);
      return;
    }
    if (gpuRendererRef.current === null && budget.qualityTier === 0) return;
    const hwTier = selectOrbQualityTier({
      gpuRenderer: gpuRendererRef.current ?? "",
      saveData: budget.saveData,
    });
    const tierOrder: Record<OrbQualityTier, number> = { low: 0, medium: 1, high: 2 };
    const effectiveAutoTier =
      budget.qualityTier > 0 && tierOrder[budget.orbTierCap] < tierOrder[hwTier]
        ? budget.orbTierCap
        : hwTier;
    handle.setQualityTier(effectiveAutoTier);
  }, [preset.tierOverride, budget.qualityTier, budget.orbTierCap, budget.saveData, isStatic]);

  // Single MotionClock render loop
  useEffect(() => {
    if (!allowMotion || !orbAllowed || !controllerRef.current) return undefined;
    return motionClock.subscribe({
      id: "gateway-orb",
      phase: "render",
      priority: 100,
      tick: (dtSec) => {
        const handle = controllerRef.current;
        if (!handle) return false;
        const uniforms = stepOrbSimulation(simRef.current, simInputsRef.current, dtSec);
        handle.draw(uniforms);
        return true;
      },
    });
  }, [allowMotion, orbAllowed, workerAttemptIdx]);

  // Static fallback effect (cached shader PNG or Canvas 2D fallback)
  useEffect(() => {
    if (!isStatic) {
      setStaticImgSrc(null);
      return;
    }
    const u = stepOrbSimulation(simRef.current, simInputsRef.current, 0.016);
    const cacheKey = `${moodTheme}:${preset.palette.violet}:${preset.palette.teal}`;
    const imgUrl = !webglLost ? captureStaticOrbImage(cacheKey, pixelSize, u, "medium") : null;
    if (imgUrl) {
      setStaticImgSrc(imgUrl);
      return;
    }
    setStaticImgSrc(null);
    if (canvasRef.current) {
      drawStaticOrb2DFallback(canvasRef.current, pixelSize, palette, u.hitBias);
    }
  }, [
    isStatic,
    moodTheme,
    pixelSize,
    palette,
    preset.palette.teal,
    preset.palette.violet,
    webglLost,
  ]);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
    if (nx * nx + ny * ny > 1.05) return;
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      downX: e.clientX,
      downY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      downTimeMs: performance.now(),
      movedPx: 0,
      samples: [{ x: e.clientX, y: e.clientY, t: performance.now() }],
    };
    simRef.current.dragging = true;
    simRef.current.spinVelX = 0;
    simRef.current.spinVelY = 0;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
    if (dragRef.current.active && dragRef.current.pointerId === e.pointerId) {
      const dx = e.clientX - dragRef.current.lastX;
      const dy = e.clientY - dragRef.current.lastY;
      dragRef.current.lastX = e.clientX;
      dragRef.current.lastY = e.clientY;
      dragRef.current.movedPx += Math.hypot(dx, dy);
      const nowMs = performance.now();
      dragRef.current.samples = [
        ...dragRef.current.samples.filter((s) => nowMs - s.t <= 80),
        { x: e.clientX, y: e.clientY, t: nowMs },
      ];
      simRef.current.spinQuat = applyOrbDragDelta(simRef.current.spinQuat, dx, dy, rect.width);
      simRef.current.lastInteractionSec = simRef.current.timeSec;
      return;
    }
    if (e.pointerType !== "touch") {
      simRef.current.tiltTargetQuat = computeHoverTiltQuat(nx, ny);
      simRef.current.lightTarget = [nx * 0.85, -ny * 0.85, 0.82];
    }
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;
    st.active = false;
    simRef.current.dragging = false;
    const rect = (stageRef.current ?? e.currentTarget).getBoundingClientRect();
    const nowMs = performance.now();
    if (st.movedPx < 6 && nowMs - st.downTimeMs < 250) {
      const ndcX = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
      const ndcY = -(((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2);
      tryTapRipple(simRef.current, ndcX, ndcY, onTap);
    } else {
      const { vx, vy } = computeReleaseSpinVelocity(st.samples, nowMs, rect.width);
      simRef.current.spinVelX = vx;
      simRef.current.spinVelY = vy;
    }
    simRef.current.lastInteractionSec = simRef.current.timeSec;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  const resetHoverTilt = () => {
    simRef.current.tiltTargetQuat = QUAT_IDENTITY;
    simRef.current.lightTarget = [0.42, 0.55, 0.72];
    if (dragRef.current.active) {
      dragRef.current.active = false;
      simRef.current.dragging = false;
      simRef.current.lastInteractionSec = simRef.current.timeSec;
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (handleOrbKeyAction(simRef.current, e.key, onTap)) {
      e.preventDefault();
    }
  };

  const reqSecText = requestRate >= 10 ? Math.round(requestRate) : Number(requestRate.toFixed(1));
  const hitPct = Math.round(hitRate * 100);
  const ariaSummary =
    requestRate > 0.05 || hitPct > 0
      ? `Gateway activity: ${String(reqSecText)} requests per second, ${String(hitPct)} percent from cache`
      : "Gateway activity: idle, calm sphere ready";

  const activeEventObj = events.length > 0 ? events[events.length - 1] : null;
  const displayLabel =
    latestLabel || scalarStatus.label || (isStatic ? "Static mode" : "Live stream");
  const displayTone: OrbEventType | "idle" =
    latestLabel && activeEventObj
      ? activeEventObj.type
      : scalarStatus.label
        ? scalarStatus.tone
        : "idle";

  const rendererAttr = isStatic ? "static" : rendererKind;

  return (
    <div
      className={[styles.shell, className ?? ""].filter(Boolean).join(" ")}
      data-testid="gateway-orb-shell"
      style={
        {
          "--orb-bloom-opacity": String(preset.bloom),
          maxWidth: `${String(size)}px`,
        } as CSSProperties
      }
    >
      <div className={styles.orbStage} ref={stageRef}>
        <div aria-hidden="true" className={styles.groundGlow} />
        <div aria-hidden="true" className={styles.outerHalo} />
        {staticImgSrc ? (
          <img
            alt=""
            className={styles.staticImg}
            data-orb-renderer="static"
            data-orb-tier="static"
            data-testid="gateway-orb"
            src={staticImgSrc}
          />
        ) : (
          <canvas
            aria-hidden="true"
            className={styles.canvas}
            data-orb-renderer={rendererAttr}
            data-orb-tier={isStatic ? "static" : activeTier}
            data-testid="gateway-orb"
            key={`${isStatic ? "static" : "gl2"}-${String(workerAttemptIdx)}`}
            ref={canvasRef}
          />
        )}
        <div
          aria-label={ariaSummary}
          className={styles.circleInteractive}
          data-testid="gateway-orb-interactive"
          onKeyDown={handleKeyDown}
          onPointerCancel={resetHoverTilt}
          onPointerDown={handlePointerDown}
          onPointerLeave={resetHoverTilt}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          role="img"
          tabIndex={0}
        />
      </div>
      <div aria-live="polite" className={styles.statusRow} data-testid="orb-status-live">
        <span aria-hidden="true" className={styles.statusDot} data-tone={displayTone} />
        <span>{displayLabel}</span>
      </div>
    </div>
  );
}
