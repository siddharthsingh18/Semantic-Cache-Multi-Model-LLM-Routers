import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatPercent } from "../lib/format";
import { useFrameBudget, useRegisterAnimation } from "../lib/frameBudget";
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

export const MAX_FLOW_PARTICLES = 200;

export interface RequestFlowDiagramProps {
  split: Record<string, number>;
  blocked: number;
  requestRate: number;
  tiers?: ReadonlyArray<GatewayTierConfig>;
  loading?: boolean;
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
  kind: "cache" | "block" | "model";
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
 * Interactive request-flow diagram showing a single prompt stream entering the
 * Oriel lens and splitting dynamically across cache + configured router tiers.
 */
export function RequestFlowDiagram({
  split,
  blocked,
  requestRate,
  tiers,
  loading = false,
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

  const targetCount = useMemo(() => {
    if (total === 0) return 0;
    const baseline = 14 + Math.min(40, Math.round(total / 8));
    const rateBoost = Math.round(requestRate * 2.4);
    const raw = Math.max(6, Math.min(MAX_FLOW_PARTICLES, baseline + rateBoost));
    return Math.max(4, Math.min(MAX_FLOW_PARTICLES, Math.round(raw * budget.particleScale)));
  }, [total, requestRate, budget.particleScale]);

  const flowAllowed = useRegisterAnimation(
    "request-flow",
    !reducedMotion && visible && inView && total > 0 && !budget.saveData,
    { priority: 60, heavyCanvas: true },
  );

  useEffect(() => {
    if (reducedMotion || !visible || !inView || total === 0 || budget.saveData || !flowAllowed) {
      return;
    }
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const palette = lanes.map((l) => resolveCssColor(l.colorCssVar, "#7c5cff"));
    const amber = resolveCssColor("--color-accent-amber", "#fbbf24");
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
    const particles: Particle[] = [];

    const spawn = (randomT = false): Particle => {
      const laneIdx = pickLane();
      const isCache = lanes[laneIdx]?.key === "cache";
      const isBlocked = !isCache && Math.random() < blockShare;
      return {
        t: randomT ? Math.random() : 0,
        speed: isCache ? 0.52 + Math.random() * 0.25 : 0.36 + Math.random() * 0.2,
        laneIdx,
        kind: isCache ? "cache" : isBlocked ? "block" : "model",
        color: isBlocked ? amber : palette[laneIdx],
        size: isCache ? 2.8 : isBlocked ? 3.2 : 2.5,
      };
    };

    for (let i = 0; i < targetCount; i += 1) {
      particles.push(spawn(true));
    }

    let rafId = 0;
    let prevTs = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (now - prevTs) / 1000));
      prevTs = now;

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

      while (particles.length < targetCount && particles.length < MAX_FLOW_PARTICLES) {
        particles.push(spawn(false));
      }
      if (particles.length > targetCount) {
        particles.length = targetCount;
      }

      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        p.t += dt * p.speed;
        if (p.t >= 1) {
          particles[i] = spawn(false);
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

        if (p.kind === "block" && p.t >= 0.3 && p.t <= 0.44) {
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

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [
    reducedMotion,
    visible,
    inView,
    total,
    lanes,
    blocked,
    targetCount,
    focusedLane,
    activeTheme,
    budget.saveData,
    flowAllowed,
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
    return (
      <GlassCard className={styles.card} tint="neutral">
        <div className={styles.header}>
          <h3 className={styles.title}>Request flow</h3>
        </div>
        <ChartEmptyGuide
          description="Live traffic splits here into semantic cache and configured model tiers."
          subTitle="No flow data"
          variant="flow"
        />
      </GlassCard>
    );
  }

  const flowMode = reducedMotion ? "static" : visible && inView ? "active" : "paused";
  const activeLane = lanes.find((l) => l.key === focusedLane) ?? null;

  return (
    <GlassCard className={styles.card} tint="neutral">
      <div className={styles.header}>
        <h3 className={styles.title}>Request flow</h3>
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
          · {total.toLocaleString()} routed ({lanes.length} lanes · max {targetCount}/
          {MAX_FLOW_PARTICLES} particles)
        </span>
      </div>

      <div
        className={styles.stage}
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

          <circle cx={LENS_X} cy={LENS_Y} fill={`url(#${uid}-lens)`} r={34} />
          <circle
            cx={LENS_X}
            cy={LENS_Y}
            fill="var(--elev-overlay-fill)"
            r={18}
            stroke="var(--elev-overlay-border)"
            strokeWidth={1.5}
          />
          <text className={styles.laneMeta} textAnchor="middle" x={LENS_X} y={LENS_Y + 32}>
            Lens + Guard
          </text>
        </svg>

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
                    lane.key === "cache"
                      ? "cache"
                      : lane.key === "small"
                        ? "small"
                        : "large"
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

      <table className="srOnly">
        <caption>Request flow lanes</caption>
        <thead>
          <tr>
            <th>Lane</th>
            <th>Requests</th>
            <th>Share</th>
          </tr>
        </thead>
        <tbody>
          {lanes.map((l) => (
            <tr key={l.key}>
              <td>{l.label}</td>
              <td>{l.count}</td>
              <td>{formatPercent(l.fraction)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </GlassCard>
  );
}
