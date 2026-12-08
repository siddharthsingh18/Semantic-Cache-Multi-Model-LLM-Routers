import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { useFrameBudget, useRegisterAnimation } from "../lib/frameBudget";
import { useDocumentVisible } from "../lib/useDocumentVisible";
import { useInViewport } from "../lib/useInViewport";
import { useReducedMotion } from "../lib/useReducedMotion";
import { computeTargetParticleCount, MAX_FLOW_PARTICLES } from "./chartHelpers";
import styles from "./Charts.module.css";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { GlassCard } from "./GlassCard";
import { Skeleton } from "./Skeleton";
import { StatusIcon, type StatusIconKind } from "./StatusIcon";

export type FlowLaneKey = "cache" | "blocked" | "small" | "large";

export interface RequestFlowDiagramProps {
  total: number;
  split: Record<string, number>;
  blocked: number;
  requestRateRpm: number;
  guardEnabled?: boolean;
  hitRate?: number;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
}

interface Point2D {
  x: number;
  y: number;
}

interface CubicSegment {
  p0: Point2D;
  p1: Point2D;
  p2: Point2D;
  p3: Point2D;
}

const VIEW_W = 680;
const VIEW_H = 264;
const LENS_CX = 248;
const LENS_CY = 132;

const CURVE_INCOMING: CubicSegment = {
  p0: { x: 28, y: 132 },
  p1: { x: 96, y: 131.2 },
  p2: { x: 160, y: 132.8 },
  p3: { x: 220, y: 132 },
};

const CURVES_OUT: Record<FlowLaneKey, CubicSegment> = {
  cache: {
    p0: { x: 274, y: 118 },
    p1: { x: 356, y: 108 },
    p2: { x: 430, y: 48 },
    p3: { x: 562, y: 46 },
  },
  blocked: {
    p0: { x: 274, y: 120 },
    p1: { x: 322, y: 158 },
    p2: { x: 418, y: 136 },
    p3: { x: 562, y: 132 },
  },
  small: {
    p0: { x: 278, y: 132 },
    p1: { x: 368, y: 132 },
    p2: { x: 452, y: 132 },
    p3: { x: 562, y: 132 },
  },
  large: {
    p0: { x: 274, y: 146 },
    p1: { x: 356, y: 156 },
    p2: { x: 430, y: 216 },
    p3: { x: 562, y: 218 },
  },
};

function segToPathD(seg: CubicSegment): string {
  return `M${String(seg.p0.x)},${String(seg.p0.y)} C${String(seg.p1.x)},${String(seg.p1.y)} ${String(seg.p2.x)},${String(seg.p2.y)} ${String(seg.p3.x)},${String(seg.p3.y)}`;
}

function evalCubic(seg: CubicSegment, t: number): Point2D {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * seg.p0.x + 3 * uu * t * seg.p1.x + 3 * u * tt * seg.p2.x + ttt * seg.p3.x,
    y: uuu * seg.p0.y + 3 * uu * t * seg.p1.y + 3 * u * tt * seg.p2.y + ttt * seg.p3.y,
  };
}

const LANE_COLORS: Record<FlowLaneKey, string> = {
  cache: "var(--color-tier-cache)",
  blocked: "var(--color-status-warning)",
  small: "var(--color-tier-small)",
  large: "var(--color-tier-large)",
};

const LANE_LABELS: Record<
  FlowLaneKey,
  { title: string; behavior: string; dotClass: string; iconKind?: StatusIconKind }
> = {
  cache: {
    title: "Cache hits",
    behavior: "Teal pulse at lens, fast upper stream",
    dotClass: styles.dotCache,
    iconKind: "hit",
  },
  blocked: {
    title: "Guard blocks",
    behavior: "Amber deflection off cache rim to fallback",
    dotClass: styles.dotBlocked,
    iconKind: "block",
  },
  small: {
    title: "Small model",
    behavior: "Indigo steady midstream",
    dotClass: styles.dotSmall,
  },
  large: {
    title: "Large model",
    behavior: "Magenta deeper lane for complex prompts",
    dotClass: styles.dotLarge,
  },
};

interface ParticleSpec {
  id: number;
  lane: FlowLaneKey;
  phaseOffset: number;
  speed: number;
  jitterY: number;
  baseRadius: number;
}

function buildParticles(count: number, weights: Record<FlowLaneKey, number>): ParticleSpec[] {
  const safeCount = Math.min(MAX_FLOW_PARTICLES, Math.max(0, count));
  if (safeCount === 0) return [];

  const keys: FlowLaneKey[] = ["cache", "blocked", "small", "large"];
  const totalWeight = Math.max(
    1,
    keys.reduce((acc, k) => acc + Math.max(0, weights[k]), 0),
  );

  // Assign lanes proportionally with deterministic even distribution.
  const allocations: FlowLaneKey[] = [];
  let cursor = 0;
  for (const key of keys) {
    const share = (weights[key] / totalWeight) * safeCount;
    const targetEnd = Math.round(cursor + share);
    while (allocations.length < targetEnd && allocations.length < safeCount) {
      allocations.push(key);
    }
    cursor += share;
  }
  while (allocations.length < safeCount) {
    allocations.push("cache");
  }
  // Ensure guard blocks appear when blocked > 0 even at small totals
  if (weights.blocked > 0 && !allocations.includes("blocked")) {
    allocations[allocations.length - 1] = "blocked";
  }

  const out: ParticleSpec[] = [];
  for (let i = 0; i < safeCount; i++) {
    const lane = allocations[i];
    const speedByLane: Record<FlowLaneKey, number> = {
      cache: 0.46,
      blocked: 0.36,
      small: 0.32,
      large: 0.24,
    };
    const radiusByLane: Record<FlowLaneKey, number> = {
      cache: 3.1,
      blocked: 3.4,
      small: 3.0,
      large: 3.8,
    };
    // Spread particles stably around lane centerline using golden-ratio quasi-random sequence
    const frac = (i * 0.6180339887) % 1;
    out.push({
      id: i,
      lane,
      phaseOffset: i / safeCount,
      speed: speedByLane[lane] * (0.9 + frac * 0.2),
      jitterY: (frac - 0.5) * 4.2,
      baseRadius: radiusByLane[lane],
    });
  }
  return out;
}

function sampleParticlePosition(
  spec: ParticleSpec,
  progress: number,
): {
  x: number;
  y: number;
  fill: string;
  r: number;
  opacity: number;
  isAtLensHit: boolean;
  isBlockDeflect: boolean;
} {
  const splitT = 0.32;
  if (progress < splitT) {
    const localT = progress / splitT;
    const pt = evalCubic(CURVE_INCOMING, localT);
    return {
      x: pt.x,
      y: pt.y + spec.jitterY * (1 - localT * 0.6),
      fill: "var(--color-accent-primary)",
      r: 2.7,
      opacity: Math.min(1, 0.3 + localT * 0.7),
      isAtLensHit: false,
      isBlockDeflect: false,
    };
  }

  const outT = (progress - splitT) / (1 - splitT);
  const pt = evalCubic(CURVES_OUT[spec.lane], outT);
  const nearLens = outT < 0.22;
  const fadeOut = outT > 0.88 ? Math.max(0.15, (1 - outT) / 0.12) : 1;

  if (spec.lane === "cache") {
    return {
      x: pt.x,
      y: pt.y + spec.jitterY * 0.65,
      fill: nearLens ? "var(--color-accent-teal)" : LANE_COLORS.cache,
      r: nearLens ? spec.baseRadius + 1.1 : spec.baseRadius,
      opacity: fadeOut,
      isAtLensHit: outT < 0.14,
      isBlockDeflect: false,
    };
  }

  if (spec.lane === "blocked") {
    const isDeflecting = outT < 0.42;
    return {
      x: pt.x,
      y: pt.y,
      fill: isDeflecting ? LANE_COLORS.blocked : LANE_COLORS.small,
      r: isDeflecting ? spec.baseRadius + 0.9 : 3.0,
      opacity: fadeOut,
      isAtLensHit: false,
      isBlockDeflect: outT < 0.28,
    };
  }

  return {
    x: pt.x,
    y: pt.y + spec.jitterY * 0.75,
    fill: LANE_COLORS[spec.lane],
    r: spec.baseRadius,
    opacity: fadeOut * 0.94,
    isAtLensHit: false,
    isBlockDeflect: false,
  };
}

export function RequestFlowDiagram({
  total,
  split,
  blocked,
  requestRateRpm,
  guardEnabled = true,
  hitRate,
  loading = false,
  error,
  onRetry,
}: RequestFlowDiagramProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const isInViewport = useInViewport(wrapRef);
  const isDocVisible = useDocumentVisible();
  const reducedMotion = useReducedMotion();
  const budget = useFrameBudget();
  const dataConstrained = budget.reducedData || budget.saveData;

  const [activeLane, setActiveLane] = useState<FlowLaneKey | null>(null);

  const lensGradId = useId();
  const cacheLaneGradId = useId();
  const smallLaneGradId = useId();
  const largeLaneGradId = useId();
  const inLaneGradId = useId();
  const glowFilterId = useId();

  const particleRefs = useRef<Array<SVGCircleElement | null>>([]);
  const hitPulseRef = useRef<SVGCircleElement | null>(null);
  const blockSparkRef = useRef<SVGCircleElement | null>(null);
  const timeAccumRef = useRef(0);

  const splitMap = new Map(Object.entries(split));
  const cacheCount = splitMap.get("cache") ?? 0;
  const smallCount = splitMap.get("small") ?? 0;
  const largeCount = splitMap.get("large") ?? 0;
  const blockedCount = Math.max(0, blocked);

  const rawTargetParticleCount = computeTargetParticleCount(requestRateRpm, total);
  const targetParticleCount =
    rawTargetParticleCount > 0
      ? Math.max(
          1,
          Math.min(
            MAX_FLOW_PARTICLES,
            Math.round(rawTargetParticleCount * budget.particleMultiplier),
          ),
        )
      : 0;

  const particles = useMemo(
    () =>
      buildParticles(targetParticleCount, {
        cache: cacheCount,
        blocked: blockedCount,
        small: smallCount,
        large: largeCount,
      }),
    [targetParticleCount, cacheCount, blockedCount, smallCount, largeCount],
  );

  const isPaused = !reducedMotion && (!isInViewport || !isDocVisible || dataConstrained);
  const shouldAnimate =
    !reducedMotion && isInViewport && isDocVisible && !dataConstrained && particles.length > 0;
  useRegisterAnimation("request-flow-particles", shouldAnimate);

  useEffect(() => {
    if (!shouldAnimate || typeof window === "undefined") {
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    const prevR = new Float32Array(particles.length);
    const prevOpacity = new Float32Array(particles.length);
    const prevFill = new Array<string>(particles.length).fill("");
    let prevHitPulseOp = "";
    let prevBlockSparkOp = "";

    const step = (now: number) => {
      const dt = Math.min(0.064, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      timeAccumRef.current += dt;

      let cacheHitsAtLens = 0;
      let guardBlocksAtLens = 0;

      for (let i = 0; i < particles.length; i++) {
        const spec = particles[i];
        const el = particleRefs.current[i];
        if (!el) continue;

        const progress = (spec.phaseOffset + timeAccumRef.current * spec.speed) % 1;
        const pos = sampleParticlePosition(spec, progress);
        el.setAttribute("cx", pos.x.toFixed(1));
        el.setAttribute("cy", pos.y.toFixed(1));
        if (Math.abs(prevR[i] - pos.r) > 0.05) {
          prevR[i] = pos.r;
          el.setAttribute("r", pos.r.toFixed(2));
        }
        if (prevFill[i] !== pos.fill) {
          prevFill[i] = pos.fill;
          el.setAttribute("fill", pos.fill);
        }
        if (Math.abs(prevOpacity[i] - pos.opacity) > 0.04) {
          prevOpacity[i] = pos.opacity;
          el.setAttribute("opacity", pos.opacity.toFixed(2));
        }

        if (pos.isAtLensHit) cacheHitsAtLens += 1;
        if (pos.isBlockDeflect) guardBlocksAtLens += 1;
      }

      if (hitPulseRef.current) {
        const nextOp =
          cacheHitsAtLens > 0 ? Math.min(0.75, 0.2 + cacheHitsAtLens * 0.14).toFixed(2) : "0.14";
        if (prevHitPulseOp !== nextOp) {
          prevHitPulseOp = nextOp;
          const pulseScale = cacheHitsAtLens > 0 ? 1 + Math.min(0.45, cacheHitsAtLens * 0.08) : 1;
          hitPulseRef.current.setAttribute("opacity", nextOp);
          hitPulseRef.current.setAttribute("r", (12 * pulseScale).toFixed(1));
        }
      }

      if (blockSparkRef.current) {
        const nextOp =
          guardBlocksAtLens > 0 ? Math.min(0.9, 0.25 + guardBlocksAtLens * 0.22).toFixed(2) : "0";
        if (prevBlockSparkOp !== nextOp) {
          prevBlockSparkOp = nextOp;
          blockSparkRef.current.setAttribute("opacity", nextOp);
          blockSparkRef.current.setAttribute("r", guardBlocksAtLens > 0 ? "11" : "6");
        }
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [shouldAnimate, particles]);

  if (loading && total === 0) {
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Request flow</h3>
        </div>
        <Skeleton height="16.5rem" variant="rect" />
      </GlassCard>
    );
  }

  if (error && total === 0) {
    const message = error instanceof Error ? error.message : "Failed to load request flow.";
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Request flow</h3>
        </div>
        <ErrorState
          headingLevel="h3"
          message={message}
          onRetry={onRetry}
          title="Flow diagram unavailable"
        />
      </GlassCard>
    );
  }

  if (total === 0) {
    return (
      <GlassCard className={styles.card}>
        <div className={styles.header}>
          <h3 className={styles.title}>Request flow</h3>
        </div>
        <EmptyState
          description="Live request particles split through the lens into cache, small, and large lanes once traffic arrives."
          headingLevel="h3"
          title="No request flow"
        />
      </GlassCard>
    );
  }

  const countForLane: Record<FlowLaneKey, number> = {
    cache: cacheCount,
    blocked: blockedCount,
    small: smallCount,
    large: largeCount,
  };
  const pctFor = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);

  const laneOrder: FlowLaneKey[] = ["cache", "blocked", "small", "large"];
  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.key === "Escape") {
      setActiveLane(null);
      return;
    }
    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowRight" ||
      event.key === "ArrowUp" ||
      event.key === "ArrowLeft"
    ) {
      event.preventDefault();
      const idx = activeLane ? laneOrder.indexOf(activeLane) : -1;
      const delta = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
      const next = idx === -1 ? 0 : (idx + delta + laneOrder.length) % laneOrder.length;
      setActiveLane(laneOrder[next]);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveLane(laneOrder[0]);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveLane(laneOrder[laneOrder.length - 1]);
    }
  };

  const effectiveHitRate =
    typeof hitRate === "number" ? Math.round(hitRate * 100) : pctFor(cacheCount);
  const summaryLabel = `Request flow diagram: incoming stream enters the semantic cache lens at ${String(requestRateRpm)} req/min and splits into cache hits (${String(cacheCount)}), slot-guard deflections (${String(blockedCount)}), small model (${String(smallCount)}), and large model (${String(largeCount)}). Use arrow keys to inspect lanes.`;

  const isLaneDimmed = (lane: FlowLaneKey) => {
    if (activeLane === null) return false;
    if (activeLane === "blocked" && lane === "small") return false;
    return activeLane !== lane;
  };

  const activeTooltipPos: Record<FlowLaneKey, { left: string; top: string }> = {
    cache: { left: "66%", top: "0.75rem" },
    blocked: { left: "50%", top: "4.5rem" },
    small: { left: "66%", top: "4.25rem" },
    large: { left: "66%", top: "8rem" },
  };

  return (
    <GlassCard className={styles.card}>
      <div className={styles.header}>
        <h3 className={styles.title}>Request flow</h3>
        <span className={styles.subtitle}>
          {requestRateRpm} req/min · {particles.length} active particles (max {MAX_FLOW_PARTICLES})
        </span>
      </div>

      <div aria-label="Request flow lane legend" className={styles.legendInline} role="group">
        {laneOrder.map((key) => {
          const meta = LANE_LABELS[key];
          const isSelected = activeLane === key;
          const isDimmed = activeLane !== null && activeLane !== key;
          return (
            <button
              aria-pressed={isSelected}
              className={[
                styles.legendPill,
                isSelected ? styles.legendPillActive : "",
                isDimmed ? styles.legendPillDim : "",
              ]
                .filter(Boolean)
                .join(" ")}
              data-dimmed={isDimmed ? "true" : "false"}
              key={key}
              onBlur={() => {
                setActiveLane(null);
              }}
              onClick={() => {
                setActiveLane((prev) => (prev === key ? null : key));
              }}
              onFocus={() => {
                setActiveLane(key);
              }}
              onMouseEnter={() => {
                setActiveLane(key);
              }}
              onMouseLeave={() => {
                setActiveLane(null);
              }}
              type="button"
            >
              {meta.iconKind ? (
                <StatusIcon kind={meta.iconKind} size={12} />
              ) : (
                <span aria-hidden="true" className={`${styles.dot} ${meta.dotClass}`} />
              )}
              <span>
                {meta.title} {countForLane[key].toLocaleString()}
              </span>
            </button>
          );
        })}
      </div>

      <div
        className={styles.chartWrap}
        data-paused={isPaused ? "true" : "false"}
        data-static={reducedMotion ? "true" : "false"}
        data-testid="request-flow-diagram"
        ref={wrapRef}
      >
        <svg
          aria-label={summaryLabel}
          className={`${styles.flowSvg} ${styles.svgInteractive}`}
          onBlur={() => {
            setActiveLane(null);
          }}
          onFocus={() => {
            setActiveLane((prev) => prev ?? "cache");
          }}
          onKeyDown={handleKeyDown}
          onMouseLeave={() => {
            setActiveLane(null);
          }}
          role="img"
          tabIndex={0}
          viewBox={`0 0 ${String(VIEW_W)} ${String(VIEW_H)}`}
        >
          <defs>
            <linearGradient id={inLaneGradId} x1="0%" x2="100%" y1="0%" y2="0%">
              <stop offset="0%" stopColor="var(--color-accent-primary)" stopOpacity={0.28} />
              <stop offset="100%" stopColor="var(--color-accent-primary)" stopOpacity={0.92} />
            </linearGradient>

            <linearGradient id={cacheLaneGradId} x1="0%" x2="100%" y1="0%" y2="0%">
              <stop offset="0%" stopColor="var(--color-accent-teal)" />
              <stop offset="100%" stopColor="var(--color-tier-cache)" />
            </linearGradient>

            <linearGradient id={smallLaneGradId} x1="0%" x2="100%" y1="0%" y2="0%">
              <stop offset="0%" stopColor="var(--color-tier-small)" />
              <stop offset="100%" stopColor="var(--color-accent-primary)" />
            </linearGradient>

            <linearGradient id={largeLaneGradId} x1="0%" x2="100%" y1="0%" y2="0%">
              <stop offset="0%" stopColor="var(--color-tier-large)" />
              <stop offset="100%" stopColor="var(--color-accent-secondary)" />
            </linearGradient>

            <radialGradient cx="50%" cy="50%" id={lensGradId} r="50%">
              <stop offset="0%" stopColor="var(--color-accent-primary)" stopOpacity={0.5} />
              <stop offset="65%" stopColor="var(--color-accent-teal)" stopOpacity={0.22} />
              <stop offset="100%" stopColor="var(--color-bg-canvas)" stopOpacity={0.04} />
            </radialGradient>

            <filter
              filterUnits="userSpaceOnUse"
              height={VIEW_H}
              id={glowFilterId}
              width={VIEW_W}
              x={0}
              y={0}
            >
              <feGaussianBlur stdDeviation="3" />
            </filter>
          </defs>

          {/* Incoming single prompt stream */}
          <path
            className={styles.flowLaneGlow}
            d={segToPathD(CURVE_INCOMING)}
            filter={budget.glowBlurEnabled ? `url(#${glowFilterId})` : undefined}
            stroke="var(--color-accent-primary)"
            strokeWidth={7}
          />
          <path
            className={styles.flowLanePath}
            d={segToPathD(CURVE_INCOMING)}
            stroke={`url(#${inLaneGradId})`}
            strokeWidth={2.5}
          />

          {/* Three primary split SVG lanes + blocked deflection curve */}
          {(
            [
              {
                key: "cache" as const,
                stroke: `url(#${cacheLaneGradId})`,
                glow: "var(--color-tier-cache)",
                w: 3,
              },
              {
                key: "small" as const,
                stroke: `url(#${smallLaneGradId})`,
                glow: "var(--color-tier-small)",
                w: 2.25,
              },
              {
                key: "large" as const,
                stroke: `url(#${largeLaneGradId})`,
                glow: "var(--color-tier-large)",
                w: 2.25,
              },
            ] as const
          ).map((lane) => {
            const dimmed = isLaneDimmed(lane.key);
            const pathD = segToPathD(CURVES_OUT[lane.key]);
            return (
              <g
                className={dimmed ? styles.flowLaneDim : undefined}
                data-lane={lane.key}
                key={lane.key}
                onMouseEnter={() => {
                  setActiveLane(lane.key);
                }}
              >
                <path
                  className={styles.flowLaneGlow}
                  d={pathD}
                  filter={budget.glowBlurEnabled ? `url(#${glowFilterId})` : undefined}
                  stroke={lane.glow}
                  strokeWidth={7}
                />
                <path
                  className={styles.flowLanePath}
                  d={pathD}
                  stroke={lane.stroke}
                  strokeWidth={lane.w}
                />
              </g>
            );
          })}

          {/* Deflection curve shown visibly for slot-guard blocks */}
          <path
            className={
              isLaneDimmed("blocked")
                ? `${styles.flowLanePath} ${styles.flowLaneDim}`
                : styles.flowLanePath
            }
            d={segToPathD(CURVES_OUT.blocked)}
            data-lane="blocked"
            opacity={blockedCount > 0 || activeLane === "blocked" ? 0.65 : 0.22}
            stroke="var(--color-status-warning)"
            strokeDasharray="4 4"
            strokeWidth={1.5}
          />
          {blockedCount > 0 && (
            <text className={styles.flowNodeMeta} textAnchor="middle" x={392} y={168}>
              Blocked {blockedCount.toLocaleString()}
            </text>
          )}

          {/* Optical lens prism splitting the incoming stream */}
          <g data-testid="flow-lens">
            <ellipse cx={LENS_CX} cy={LENS_CY} fill={`url(#${lensGradId})`} rx={30} ry={54} />
            <ellipse className={styles.flowLensRing} cx={LENS_CX} cy={LENS_CY} rx={28} ry={52} />
            {guardEnabled && (
              <path className={styles.flowGuardArc} d="M254,84 A28,50 0 0,1 275,126" />
            )}
            <circle
              cx={274}
              cy={118}
              fill="var(--color-tier-cache)"
              opacity="0.22"
              r={12}
              ref={hitPulseRef}
            />
            <circle
              cx={274}
              cy={120}
              fill="var(--color-status-warning-soft)"
              opacity={reducedMotion && blockedCount > 0 ? "0.65" : "0"}
              r={9}
              ref={blockSparkRef}
              stroke="var(--color-status-warning)"
              strokeWidth={1.25}
            />
            <text className={styles.flowNodeMeta} textAnchor="middle" x={LENS_CX} y={LENS_CY + 70}>
              Semantic lens
            </text>
          </g>

          {/* Moving or static reduced-motion particles along the SVG paths */}
          <g data-testid="flow-particles-layer">
            {particles.map((spec, idx) => {
              const initialProgress = spec.phaseOffset;
              const initial = sampleParticlePosition(spec, initialProgress);
              const dimmed = isLaneDimmed(spec.lane);
              return (
                <circle
                  cx={initial.x.toFixed(1)}
                  cy={initial.y.toFixed(1)}
                  data-lane={spec.lane}
                  data-testid="flow-particle"
                  fill={initial.fill}
                  key={spec.id}
                  opacity={dimmed ? 0.16 : initial.opacity}
                  r={initial.r}
                  ref={(el) => {
                    particleRefs.current[idx] = el;
                  }}
                />
              );
            })}
          </g>

          {/* Left source label */}
          <text className={styles.flowNodeTitle} x={24} y={108}>
            Requests
          </text>
          <text className={styles.flowNodeMeta} x={24} y={154}>
            {total.toLocaleString()} total
          </text>

          {/* Right lane labels */}
          <text className={styles.flowNodeTitle} x={574} y={42}>
            Cache
          </text>
          <text className={styles.flowNodeMeta} x={574} y={58}>
            {cacheCount.toLocaleString()} ({pctFor(cacheCount)}%)
          </text>

          <text className={styles.flowNodeTitle} x={574} y={128}>
            Small
          </text>
          <text className={styles.flowNodeMeta} x={574} y={144}>
            {smallCount.toLocaleString()} ({pctFor(smallCount)}%)
          </text>

          <text className={styles.flowNodeTitle} x={574} y={214}>
            Large
          </text>
          <text className={styles.flowNodeMeta} x={574} y={230}>
            {largeCount.toLocaleString()} ({pctFor(largeCount)}%)
          </text>
        </svg>

        {activeLane !== null && (
          <div
            className={styles.glassTooltip}
            data-testid="flow-chart-tooltip"
            role="status"
            style={{
              left: activeTooltipPos[activeLane].left,
              top: activeTooltipPos[activeLane].top,
              transform: "translateX(-50%)",
            }}
          >
            <div className={styles.tooltipTitle}>{LANE_LABELS[activeLane].title}</div>
            <div className={styles.tooltipRow}>
              <span>Volume</span>
              <span className={styles.tooltipVal}>
                {countForLane[activeLane].toLocaleString()} ({pctFor(countForLane[activeLane])}%)
              </span>
            </div>
            <div className={styles.tooltipRow}>
              <span>Behaviour</span>
              <span className={styles.tooltipVal}>{LANE_LABELS[activeLane].behavior}</span>
            </div>
          </div>
        )}

        <table className={styles.srOnly}>
          <caption>Request flow breakdown through the semantic cache lens</caption>
          <thead>
            <tr>
              <th scope="col">Lane</th>
              <th scope="col">Requests</th>
              <th scope="col">Share</th>
              <th scope="col">Behaviour</th>
            </tr>
          </thead>
          <tbody>
            {laneOrder.map((key) => (
              <tr key={key}>
                <td>{LANE_LABELS[key].title}</td>
                <td>{countForLane[key]}</td>
                <td>{pctFor(countForLane[key])}%</td>
                <td>{LANE_LABELS[key].behavior}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className={styles.flowFooter}>
        <span>
          {reducedMotion
            ? "Static particle snapshot (reduced motion)"
            : isPaused
              ? "Flow animation paused off-screen"
              : "Teal hits flash straight through; amber blocks deflect off the cache rim"}
        </span>
        <span className={styles.flowMetaBadge}>
          hit rate {effectiveHitRate}% · guard {guardEnabled ? "on" : "off"}
        </span>
      </div>
    </GlassCard>
  );
}
