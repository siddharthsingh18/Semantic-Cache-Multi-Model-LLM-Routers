import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { formatPercent } from "../lib/format";
import { useFrameBudget, useRegisterAnimation } from "../lib/frameBudget";
import { motionClock } from "../lib/motionClock";
import { useActiveMoodTheme } from "../lib/moodStore";
import { resolveOrderedTiers } from "../lib/tiers";
import type { GatewayTierConfig } from "../lib/types";
import { useDocumentVisible } from "../lib/useDocumentVisible";
import { useReducedMotion } from "../lib/useMediaQuery";
import { ChartEmptyGuide } from "./ChartEmptyGuide";
import { GlassCard } from "./GlassCard";
import { PrismIcon } from "./PrismIcon";
import styles from "./RequestFlowDiagram.module.css";
import { SemanticShape } from "./SemanticShape";
import { Skeleton } from "./Skeleton";

export const MAX_FLOW_PARTICLES = 120;

export interface RequestFlowBurst {
  seq: number;
  counts: Record<string, number>;
  blocked: number;
  errors?: number;
}

export interface RequestFlowDiagramProps {
  split: Record<string, number>;
  blocked: number;
  errors?: number;
  requestRate: number;
  tiers?: ReadonlyArray<GatewayTierConfig>;
  loading?: boolean;
  variant?: "standalone" | "hero";
  lensCenterNode?: ReactNode;
  burstDelta?: RequestFlowBurst;
}

interface LaneGeometry {
  key: string;
  label: string;
  providerModel?: string;
  count: number;
  fraction: number;
  colorCssVar: string;
  startY: number;
  endY: number;
  pathD: string;
}

interface Particle {
  t: number;
  speed: number;
  laneIdx: number;
  kind: "cache" | "block" | "error" | "model";
  color: string;
  size: number;
}

const VB_W = 560;
const VB_H = 228;
const INTAKE_X = 28;
const LENS_X = 216;
const LENS_Y = VB_H / 2;
const OUT_X = 432;

function quadBezier(
  t: number,
  p0x: number,
  p0y: number,
  cx: number,
  cy: number,
  p1x: number,
  p1y: number,
): [number, number] {
  const mt = 1 - t;
  return [
    mt * mt * p0x + 2 * mt * t * cx + t * t * p1x,
    mt * mt * p0y + 2 * mt * t * cy + t * t * p1y,
  ];
}

function resolveCssColor(varNameOrExpr: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const match = /^var\((--[^)]+)\)$/.exec(varNameOrExpr.trim());
  const cssVar = match ? match[1] : varNameOrExpr;
  const val = window.getComputedStyle(document.documentElement).getPropertyValue(cssVar).trim();
  return val || fallback;
}

/**
 * Optical lens diagram showing live requests entering the Oriel prism and splitting
 * accurately across cache, guard deflections, and configured model tiers.
 */
export function RequestFlowDiagram({
  split,
  blocked,
  errors = 0,
  requestRate,
  tiers,
  loading = false,
  variant = "standalone",
  lensCenterNode,
  burstDelta,
}: RequestFlowDiagramProps) {
  const uid = useId();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reducedMotion = useReducedMotion();
  const visible = useDocumentVisible();
  const activeTheme = useActiveMoodTheme();
  const budget = useFrameBudget();
  const [inView, setInView] = useState(true);
  const [focusedLane, setFocusedLane] = useState<string | null>(null);
  const pendingBurstsRef = useRef<Array<{ laneKey: string; isBlock: boolean; isError?: boolean }>>([]);
  const lastBurstSeqRef = useRef(0);

  const orderedMeta = useMemo(() => resolveOrderedTiers(tiers, split), [tiers, split]);
  const total = useMemo(
    () => orderedMeta.reduce((sum, meta) => sum + (split[meta.key] ?? 0), 0),
    [orderedMeta, split],
  );

  const lanes: LaneGeometry[] = useMemo(() => {
    const countLanes = Math.max(1, orderedMeta.length);
    const padY = 40;
    const spanY = VB_H - padY * 2;
    return orderedMeta.map((meta, idx) => {
      const y = countLanes === 1 ? LENS_Y : padY + (idx / (countLanes - 1)) * spanY;
      const count = split[meta.key] ?? 0;
      const fraction = total > 0 ? count / total : 0;
      const ctrlX = (LENS_X + OUT_X) / 2;
      return {
        key: meta.key,
        label: meta.label,
        providerModel: meta.providerModel,
        count,
        fraction,
        colorCssVar: meta.colorCssVar,
        startY: LENS_Y,
        endY: y,
        pathD: `M ${String(LENS_X)} ${String(LENS_Y)} Q ${String(ctrlX)} ${String(y)}, ${String(OUT_X)} ${String(y)}`,
      };
    });
  }, [orderedMeta, split, total]);

  // Queue real delta requests whenever live traffic completes
  useEffect(() => {
    if (!burstDelta || burstDelta.seq === lastBurstSeqRef.current) return;
    lastBurstSeqRef.current = burstDelta.seq;

    const queued: Array<{ laneKey: string; isBlock: boolean; isError?: boolean }> = [];
    const totalDelta =
      Object.values(burstDelta.counts).reduce((a, b) => a + Math.max(0, b), 0) +
      Math.max(0, burstDelta.blocked) +
      Math.max(0, burstDelta.errors ?? 0);
    const scale = totalDelta > MAX_FLOW_PARTICLES ? MAX_FLOW_PARTICLES / totalDelta : 1;

    for (const [key, cnt] of Object.entries(burstDelta.counts)) {
      const n = cnt > 0 ? Math.max(1, Math.round(cnt * scale)) : 0;
      for (let i = 0; i < n; i += 1) {
        queued.push({ laneKey: key, isBlock: false });
      }
    }
    const blockN = burstDelta.blocked > 0 ? Math.max(1, Math.round(burstDelta.blocked * scale)) : 0;
    for (let i = 0; i < blockN; i += 1) {
      queued.push({ laneKey: "small", isBlock: true });
    }
    const errorN =
      (burstDelta.errors ?? 0) > 0
        ? Math.max(1, Math.round((burstDelta.errors ?? 0) * scale))
        : 0;
    for (let i = 0; i < errorN; i += 1) {
      queued.push({ laneKey: "large", isBlock: false, isError: true });
    }

    pendingBurstsRef.current.push(...queued.slice(0, MAX_FLOW_PARTICLES));
  }, [burstDelta]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        setInView(entries.some((entry) => entry.isIntersecting));
      },
      { threshold: 0.05 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
    };
  }, []);

  const heavyTrafficGlow = requestRate >= 10 || budget.particleScale <= 0.5;
  const targetCount = useMemo(() => {
    if (total === 0) return 0;
    if (requestRate <= 0.08 && focusedLane === null) {
      return Math.min(MAX_FLOW_PARTICLES, pendingBurstsRef.current.length);
    }
    // Under heavy traffic, cap discrete packets below 120 and express intensity via lane density glow
    const effectiveCap = heavyTrafficGlow ? 64 : MAX_FLOW_PARTICLES;
    const baseline = 10 + Math.min(24, Math.round(total / 12));
    const rateBoost = Math.round(Math.min(18, requestRate) * 2.2);
    const raw = Math.max(6, Math.min(effectiveCap, baseline + rateBoost));
    return Math.max(4, Math.min(effectiveCap, Math.round(raw * budget.particleScale)));
  }, [total, requestRate, focusedLane, budget.particleScale, heavyTrafficGlow]);

  const hasLiveWork =
    requestRate > 0.08 ||
    focusedLane !== null ||
    pendingBurstsRef.current.length > 0;

  const flowAllowed = useRegisterAnimation(
    "request-flow",
    !reducedMotion && visible && inView && total > 0 && !budget.saveData && hasLiveWork,
    { priority: variant === "hero" ? 95 : 60, heavyCanvas: true },
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (
      reducedMotion ||
      !visible ||
      !inView ||
      total === 0 ||
      budget.saveData ||
      !flowAllowed
    ) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    const palette = lanes.map((l) => resolveCssColor(l.colorCssVar, "#7c5cff"));
    const amber = resolveCssColor("--color-accent-amber", "#fbbf24");
    const rose = resolveCssColor("--color-status-danger", "#fb7185");
    const whiteGlow = resolveCssColor("--color-text-primary", "#f4f0ff");

    const weights = lanes.map((l) => Math.max(0.05, l.fraction));
    const wSum = weights.reduce((a, b) => a + b, 0);
    const cdf: number[] = [];
    let acc = 0;
    for (const w of weights) {
      acc += w / wSum;
      cdf.push(acc);
    }

    const pickLane = () => {
      const r = Math.random();
      const idx = cdf.findIndex((c) => r <= c);
      return idx >= 0 ? idx : 0;
    };

    const blockShare = total > 0 ? Math.min(0.35, blocked / total) : 0;
    const errorShare = total > 0 ? Math.min(0.25, errors / total) : 0;
    const particles: Particle[] = [];

    const spawnFromSpec = (
      laneIdx: number,
      isBlocked: boolean,
      randomT: boolean,
      isError = false,
    ): Particle => {
      const isCache = lanes[laneIdx]?.key === "cache" && !isBlocked && !isError;
      return {
        t: randomT ? Math.random() : 0,
        speed: isCache ? 0.62 + Math.random() * 0.2 : isError ? 0.36 + Math.random() * 0.12 : 0.44 + Math.random() * 0.18,
        laneIdx,
        kind: isCache ? "cache" : isBlocked ? "block" : isError ? "error" : "model",
        color: isBlocked ? amber : isError ? rose : palette[laneIdx] ?? whiteGlow,
        size: isCache ? 2.8 : isBlocked ? 3.2 : isError ? 2.9 : 2.5,
      };
    };

    // Drain any real queued delta photons first
    while (pendingBurstsRef.current.length > 0 && particles.length < MAX_FLOW_PARTICLES) {
      const next = pendingBurstsRef.current.shift();
      if (!next) break;
      const matchedIdx = Math.max(
        0,
        lanes.findIndex((l) => l.key === next.laneKey),
      );
      const p = spawnFromSpec(matchedIdx, next.isBlock, false, Boolean(next.isError));
      p.t = -(particles.length * 0.018);
      particles.push(p);
    }

    const steadyTarget = requestRate > 0.08 || focusedLane !== null ? targetCount : 0;
    while (particles.length < steadyTarget && particles.length < MAX_FLOW_PARTICLES) {
      const laneIdx = pickLane();
      const isBlocked = lanes[laneIdx]?.key !== "cache" && Math.random() < blockShare;
      const isError = !isBlocked && lanes[laneIdx]?.key !== "cache" && Math.random() < errorShare;
      particles.push(spawnFromSpec(laneIdx, isBlocked, true, isError));
    }

    if (particles.length === 0) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    const unsub = motionClock.subscribe({
      id: "request-flow-diagram",
      phase: "render",
      priority: 75,
      tick: (dt) => {
        const rect = stage.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const pw = Math.max(1, Math.round(rect.width * dpr));
        const ph = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== pw || canvas.height !== ph) {
          canvas.width = pw;
          canvas.height = ph;
        }

        const sx = rect.width / VB_W;
        const sy = rect.height / VB_H;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, rect.width, rect.height);

        while (pendingBurstsRef.current.length > 0 && particles.length < MAX_FLOW_PARTICLES) {
          const next = pendingBurstsRef.current.shift();
          if (!next) break;
          const matchedIdx = Math.max(
            0,
            lanes.findIndex((l) => l.key === next.laneKey),
          );
          particles.push(spawnFromSpec(matchedIdx, next.isBlock, false, Boolean(next.isError)));
        }

        const wantContinuous = requestRate > 0.08 || focusedLane !== null;
        for (let i = particles.length - 1; i >= 0; i -= 1) {
          const p = particles[i];
          p.t += dt * p.speed;
          if (p.t < 0) continue;
          if (p.t >= 1) {
            if (wantContinuous && particles.length <= steadyTarget) {
              const laneIdx = pickLane();
              const isBlocked = lanes[laneIdx]?.key !== "cache" && Math.random() < blockShare;
              const isError =
                !isBlocked && lanes[laneIdx]?.key !== "cache" && Math.random() < errorShare;
              particles[i] = spawnFromSpec(laneIdx, isBlocked, false, isError);
            } else {
              particles.splice(i, 1);
            }
            continue;
          }

          let x = INTAKE_X;
          let y = LENS_Y;
          const lane = lanes[p.laneIdx];
          if (p.t < 0.34) {
            const u = p.t / 0.34;
            x = INTAKE_X + (LENS_X - INTAKE_X) * u;
            y = LENS_Y + (p.kind === "block" && u > 0.72 ? Math.sin(u * Math.PI * 3) * 8 : 0);
          } else if (lane) {
            const u = (p.t - 0.34) / 0.66;
            const ctrlX = (LENS_X + OUT_X) / 2;
            [x, y] = quadBezier(u, LENS_X, LENS_Y, ctrlX, lane.endY, OUT_X, lane.endY);
          }

          const cx = x * sx;
          const cy = y * sy;
          const fadeEdge = Math.min(1, p.t * 5, (1 - p.t) * 5);
          const isDimmed = focusedLane !== null && focusedLane !== lane?.key;

          ctx.globalAlpha = fadeEdge * (isDimmed ? 0.22 : 0.92);
          ctx.fillStyle = p.t < 0.34 ? whiteGlow : p.color;
          ctx.beginPath();
          ctx.arc(cx, cy, p.size, 0, Math.PI * 2);
          ctx.fill();

          if (p.kind === "error" && p.t >= 0.35) {
            ctx.globalAlpha = fadeEdge * 0.72;
            ctx.strokeStyle = rose;
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(cx - 4, cy - 4);
            ctx.lineTo(cx + 4, cy + 4);
            ctx.moveTo(cx + 4, cy - 4);
            ctx.lineTo(cx - 4, cy + 4);
            ctx.stroke();
          } else if (p.kind === "block" && p.t >= 0.3 && p.t <= 0.44) {
            ctx.globalAlpha = 0.55;
            ctx.strokeStyle = amber;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(LENS_X * sx, LENS_Y * sy, 12 + (p.t - 0.3) * 70, 0, Math.PI * 2);
            ctx.stroke();
          } else if (p.kind === "cache" && p.t >= 0.32 && p.t <= 0.44) {
            ctx.globalAlpha = 0.42;
            ctx.strokeStyle = palette[p.laneIdx];
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.arc(LENS_X * sx, LENS_Y * sy, 10 + (p.t - 0.32) * 55, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        if (particles.length > 0 || pendingBurstsRef.current.length > 0 || wantContinuous) {
          return true;
        }
        ctx.clearRect(0, 0, rect.width, rect.height);
        return false;
      },
    });
    return () => {
      unsub();
    };
  }, [
    reducedMotion,
    visible,
    inView,
    total,
    lanes,
    blocked,
    errors,
    requestRate,
    targetCount,
    focusedLane,
    activeTheme,
    budget.saveData,
    flowAllowed,
    burstDelta?.seq,
  ]);

  if (loading) {
    return (
      <GlassCard className={styles.card} tint="neutral">
        <Skeleton height="1.25rem" width="12rem" />
        <Skeleton height="14rem" variant="rect" />
      </GlassCard>
    );
  }

  if (total === 0) {
    const emptyGuide = (
      <ChartEmptyGuide
        description="Live traffic splits here into semantic cache and configured model tiers."
        subTitle="No flow data"
        variant="flow"
      />
    );
    if (variant === "hero") return emptyGuide;
    return (
      <GlassCard className={styles.card} tint="neutral">
        <div className={styles.header}>
          <h3 className={styles.title}>Request flow</h3>
        </div>
        {emptyGuide}
      </GlassCard>
    );
  }

  const flowMode = reducedMotion ? "static" : visible && inView ? "active" : "paused";
  const activeLane = lanes.find((l) => l.key === focusedLane) ?? null;

  const content = (
    <>
      <div className={variant === "hero" ? styles.heroHeader : styles.header}>
        {variant === "hero" ? (
          <h2 className={styles.heroTitle}>Live prism lens</h2>
        ) : (
          <h3 className={styles.title}>Request flow</h3>
        )}
        <span className={styles.summary} data-testid="request-flow-summary">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <PrismIcon name="cache" size={13} />
            Cache hits
          </span>{" "}
          ·{" "}
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <PrismIcon name="guard" size={13} />
            {blocked.toLocaleString()} guard blocks
          </span>{" "}
          · {total.toLocaleString()} routed ({lanes.length} lanes)
        </span>
      </div>

      <div
        className={[styles.stage, variant === "hero" ? styles.stageHero : ""].filter(Boolean).join(" ")}
        data-flow-density-glow={heavyTrafficGlow ? "true" : "false"}
        data-flow-mode={flowMode}
        data-particle-cap={MAX_FLOW_PARTICLES}
        data-testid="request-flow-diagram"
        ref={stageRef}
      >
        {activeLane && (
          <div className={styles.frostedTooltip} role="presentation">
            {activeLane.label}
            {activeLane.providerModel ? ` (${activeLane.providerModel})` : ""}:{" "}
            {activeLane.count.toLocaleString()} ({formatPercent(activeLane.fraction)})
          </div>
        )}

        <svg
          aria-label={`Request flow diagram: incoming prompts split across ${lanes.map((l) => `${l.label} ${formatPercent(l.fraction)}`).join(", ")}.`}
          className={styles.svg}
          role="img"
          viewBox={`0 0 ${String(VB_W)} ${String(VB_H)}`}
        >
          <defs>
            <linearGradient id={`${uid}-intake`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor="var(--color-text-primary)" stopOpacity="0.2" />
              <stop offset="100%" stopColor="var(--color-accent-violet)" stopOpacity="0.85" />
            </linearGradient>
            <radialGradient id={`${uid}-lens`}>
              <stop offset="0%" stopColor="var(--color-accent-teal)" stopOpacity="0.55" />
              <stop offset="60%" stopColor="var(--color-accent-violet)" stopOpacity="0.32" />
              <stop offset="100%" stopColor="var(--color-accent-magenta)" stopOpacity="0" />
            </radialGradient>
          </defs>

          <line
            stroke={`url(#${uid}-intake)`}
            strokeLinecap="round"
            strokeWidth={3}
            x1={INTAKE_X}
            x2={LENS_X}
            y1={LENS_Y}
            y2={LENS_Y}
          />
          <text className={styles.laneLabel} x={16} y={LENS_Y - 14}>
            Prompts
          </text>

          {lanes.map((lane) => {
            const isDimmed = focusedLane !== null && focusedLane !== lane.key;
            const strokeW = 1.6 + Math.min(4.4, lane.fraction * 5);
            return (
              <g key={lane.key} opacity={isDimmed ? 0.25 : 1}>
                {heavyTrafficGlow && lane.count > 0 && (
                  <path
                    d={lane.pathD}
                    fill="none"
                    opacity={Math.min(0.42, 0.16 + lane.fraction * 0.3)}
                    stroke={lane.colorCssVar}
                    strokeLinecap="round"
                    strokeWidth={strokeW + 6}
                  />
                )}
                <path
                  className={styles.lanePath}
                  d={lane.pathD}
                  opacity={0.78}
                  stroke={lane.colorCssVar}
                  strokeWidth={strokeW}
                />
                {reducedMotion && lane.count > 0 && (
                  <circle
                    cx={(LENS_X + OUT_X) / 2 + 34}
                    cy={lane.endY}
                    fill={lane.colorCssVar}
                    r={4}
                  />
                )}
                <circle cx={OUT_X + 10} cy={lane.endY} fill={lane.colorCssVar} r={4.5} />
                <text className={styles.laneLabel} x={OUT_X + 22} y={lane.endY - 3}>
                  {lane.label}
                </text>
                <text className={styles.laneMeta} x={OUT_X + 22} y={lane.endY + 11}>
                  {formatPercent(lane.fraction)} · {lane.count}
                </text>
              </g>
            );
          })}

          {blocked > 0 && (
            <g>
              <line
                stroke="var(--color-status-guard)"
                strokeDasharray="2 2"
                strokeWidth={1.5}
                x1={LENS_X}
                x2={LENS_X + 16}
                y1={LENS_Y - 20}
                y2={LENS_Y - 46}
              />
              <polygon
                fill="var(--color-status-guard)"
                points={`${String(LENS_X + 16)},${String(LENS_Y - 52)} ${String(LENS_X + 21)},${String(LENS_Y - 46)} ${String(LENS_X + 16)},${String(LENS_Y - 40)} ${String(LENS_X + 11)},${String(LENS_Y - 46)}`}
              />
              <text
                className={styles.laneMeta}
                fill="var(--color-status-guard)"
                x={LENS_X + 26}
                y={LENS_Y - 43}
              >
                {blocked} blocked
              </text>
            </g>
          )}

          {!lensCenterNode && (
            <>
              <circle cx={LENS_X} cy={LENS_Y} fill={`url(#${uid}-lens)`} r={34} />
              <circle
                cx={LENS_X}
                cy={LENS_Y}
                fill="var(--elev-overlay-fill)"
                r={18}
                stroke="var(--elev-overlay-border)"
                strokeWidth={1.5}
              />
            </>
          )}
          <text
            className={styles.laneMeta}
            textAnchor="middle"
            x={LENS_X}
            y={lensCenterNode ? LENS_Y + 52 : LENS_Y + 32}
          >
            Lens + Guard
          </text>
        </svg>

        {lensCenterNode && (
          <div
            className={styles.lensOrbAnchor}
            style={{
              left: `${((LENS_X / VB_W) * 100).toFixed(2)}%`,
              top: `${((LENS_Y / VB_H) * 100).toFixed(2)}%`,
            }}
          >
            {lensCenterNode}
          </div>
        )}

        {!reducedMotion && <canvas aria-hidden="true" className={styles.canvas} ref={canvasRef} />}
      </div>

      <div aria-label="Request flow lane legend" className={styles.legend} role="group">
        {lanes.map((lane) => {
          const isFocused = focusedLane === lane.key;
          const isDimmed = focusedLane !== null && !isFocused;
          return (
            <button
              className={styles.legendBtn}
              key={lane.key}
              onBlur={() => {
                setFocusedLane(null);
              }}
              onFocus={() => {
                setFocusedLane(lane.key);
              }}
              onMouseEnter={() => {
                setFocusedLane(lane.key);
              }}
              onMouseLeave={() => {
                setFocusedLane(null);
              }}
              style={{ opacity: isDimmed ? 0.45 : 1 }}
              type="button"
            >
              <span
                style={{
                  color: lane.colorCssVar,
                  display: "inline-flex",
                  alignItems: "center",
                }}
              >
                <SemanticShape
                  kind={
                    lane.key === "cache" ? "cache" : lane.key === "small" ? "small" : "large"
                  }
                  size={12}
                />
              </span>
              <span>
                {lane.label}: {lane.count.toLocaleString()} ({formatPercent(lane.fraction)})
              </span>
            </button>
          );
        })}
      </div>

      <div className="srOnly">
        <table>
          <caption>Request flow lanes</caption>
          <thead>
            <tr>
              <th>Lane</th>
              <th>Requests</th>
              <th>Share</th>
            </tr>
          </thead>
          <tbody>
            {lanes.map((lane) => (
              <tr key={lane.key}>
                <td>{lane.label}</td>
                <td>{lane.count}</td>
                <td>{formatPercent(lane.fraction)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );

  if (variant === "hero") {
    return <div className={styles.heroEmbed}>{content}</div>;
  }

  return (
    <GlassCard className={styles.card} tint="neutral">
      {content}
    </GlassCard>
  );
}
