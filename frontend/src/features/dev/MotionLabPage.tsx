import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, GlassCard } from "../../components";
import {
  applySpringTokensToRoot,
  computeDampingRatio,
  DEFAULT_SPRING_PRESETS,
  FIXED_TIMINGS,
  getExitDurationMs,
  getStaggerDelayMs,
  type SpringPresetKey,
  type SpringSpec,
  stepSpringValue,
} from "../../lib/motionLanguage";
import { motionClock } from "../../lib/motionClock";
import { useReducedMotion } from "../../lib/useMediaQuery";
import styles from "./MotionLabPage.module.css";

function buildStepCurvePath(spec: SpringSpec, width = 280, height = 56): string {
  let state = { value: 0, velocity: 0 };
  const dt = 1 / 60;
  const steps = 72; // 1.2s horizon
  const pts: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const x = (i / steps) * width;
    const clamped = Math.max(-0.2, Math.min(1.4, state.value));
    const y = height - 8 - (clamped / 1.4) * (height - 16);
    pts.push(`${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
    state = stepSpringValue(state, 1, spec, dt);
  }
  return pts.join(" ");
}

export function MotionLabPage() {
  const reducedMotion = useReducedMotion();
  const [presets, setPresets] = useState<Record<SpringPresetKey, SpringSpec>>(() => ({
    ...DEFAULT_SPRING_PRESETS,
  }));
  const [targets, setTargets] = useState<Record<SpringPresetKey, boolean>>({
    snappy: false,
    smooth: false,
    soft: false,
    number: false,
  });
  const [pucks, setPucks] = useState<Record<SpringPresetKey, number>>({
    snappy: 0,
    smooth: 0,
    soft: 0,
    number: 0,
  });
  const [frameReadout, setFrameReadout] = useState({ p50: 16.7, p95: 16.7, fps: 60 });
  const [staggerWaveActive, setStaggerWaveActive] = useState(true);

  const springStateRef = useRef<Record<SpringPresetKey, { value: number; velocity: number }>>({
    snappy: { value: 0, velocity: 0 },
    smooth: { value: 0, velocity: 0 },
    soft: { value: 0, velocity: 0 },
    number: { value: 0, velocity: 0 },
  });

  useEffect(() => {
    applySpringTokensToRoot(presets);
  }, [presets]);

  useEffect(() => {
    if (reducedMotion || typeof window === "undefined") {
      setPucks({
        snappy: targets.snappy ? 1 : 0,
        smooth: targets.smooth ? 1 : 0,
        soft: targets.soft ? 1 : 0,
        number: targets.number ? 1 : 0,
      });
      return;
    }

    const deltas: number[] = [];

    const unsub = motionClock.subscribe({
      id: "motion-lab-springs",
      phase: "update",
      priority: 80,
      tick: (dtSec) => {
        const dtMs = dtSec * 1000;
        deltas.push(dtMs);
        if (deltas.length > 60) deltas.shift();

        let anyMoving = false;
        const nextPucks: Record<SpringPresetKey, number> = { ...pucks };

        for (const key of Object.keys(presets) as SpringPresetKey[]) {
          const goal = targets[key] ? 1 : 0;
          const cur = springStateRef.current[key];
          const stepped = stepSpringValue(cur, goal, presets[key], dtSec);
          springStateRef.current[key] = stepped;
          nextPucks[key] = stepped.value;
          if (Math.abs(stepped.value - goal) > 0.001 || Math.abs(stepped.velocity) > 0.002) {
            anyMoving = true;
          }
        }

        setPucks(nextPucks);
        if (deltas.length >= 6) {
          const sorted = [...deltas].sort((a, b) => a - b);
          const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 16.7;
          const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 16.7;
          setFrameReadout({
            p50: Number(p50.toFixed(1)),
            p95: Number(p95.toFixed(1)),
            fps: Math.max(1, Math.min(240, Math.round(1000 / Math.max(1, p50)))),
          });
        }

        return anyMoving;
      },
    });

    return () => {
      unsub();
    };
    // Intentionally re-arms when targets, presets, or reducedMotion change cleanly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets, presets, reducedMotion]);

  const updateField = (
    key: SpringPresetKey,
    field: "stiffness" | "damping" | "mass",
    v: number,
  ) => {
    setPresets((prev) => ({
      ...prev,
      [key]: { ...prev[key], [field]: v },
    }));
  };

  const resetAll = () => {
    setPresets({ ...DEFAULT_SPRING_PRESETS });
    setTargets({ snappy: false, smooth: false, soft: false, number: false });
  };

  const curvePaths = useMemo(
    () => ({
      snappy: buildStepCurvePath(presets.snappy),
      smooth: buildStepCurvePath(presets.smooth),
      soft: buildStepCurvePath(presets.soft),
      number: buildStepCurvePath(presets.number),
    }),
    [presets],
  );

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleGroup}>
          <span className={styles.eyebrow}>DEV ONLY · PRISM MOTION LAB</span>
          <h1 className={styles.title}>Motion Language Tuner</h1>
          <p className={styles.subtitle}>
            Tune stiffness, damping, and mass for Oriel’s four physical presets while watching real
            frame times. Values sync live to CSS custom properties.
          </p>
        </div>
        <div className={styles.headerActions}>
          <Button onClick={resetAll} variant="ghost">
            Reset defaults
          </Button>
          <Link className={styles.backLink} to="/design">
            Brand sheet
          </Link>
          <Link className={styles.backLink} to="/">
            Back to dashboard
          </Link>
        </div>
      </header>

      <GlassCard className={styles.telemetryBar} tint="teal">
        <div className={styles.metricCluster}>
          <div className={styles.metricItem}>
            <span className={styles.metricLabel}>Frame p50</span>
            <span className={styles.metricVal} data-testid="lab-frame-p50">
              {frameReadout.p50} ms
            </span>
          </div>
          <div className={styles.metricItem}>
            <span className={styles.metricLabel}>Frame p95</span>
            <span className={styles.metricVal} data-testid="lab-frame-p95">
              {frameReadout.p95} ms
            </span>
          </div>
          <div className={styles.metricItem}>
            <span className={styles.metricLabel}>Est. FPS</span>
            <span className={styles.metricVal} data-testid="lab-fps">
              {frameReadout.fps}
            </span>
          </div>
          <div className={styles.metricItem}>
            <span className={styles.metricLabel}>Fixed Durations</span>
            <span className={styles.metricVal}>
              {FIXED_TIMINGS.tapMs}/{FIXED_TIMINGS.changeMs}/{FIXED_TIMINGS.heroMs} ms (exits{" "}
              {getExitDurationMs(FIXED_TIMINGS.changeMs)} ms)
            </span>
          </div>
        </div>
        <Badge tone={reducedMotion ? "warning" : "cache"}>
          {reducedMotion ? "Reduced / Off active" : "Interactive Motion Active"}
        </Badge>
      </GlassCard>

      <div className={styles.grid}>
        {(Object.keys(presets) as SpringPresetKey[]).map((key) => {
          const spec = presets[key];
          const ratio = computeDampingRatio(spec);
          const ratioLabel =
            ratio >= 0.96 && ratio <= 1.04
              ? `ζ ${ratio.toFixed(2)} · critical`
              : ratio < 0.96
                ? `ζ ${ratio.toFixed(2)} · spring`
                : `ζ ${ratio.toFixed(2)} · damped`;
          const numericVal = Math.round(120 + pucks[key] * 180);

          return (
            <GlassCard className={styles.presetCard} key={key} tint="violet">
              <div className={styles.cardHead}>
                <div>
                  <h2 className={styles.cardTitle}>{spec.label}</h2>
                  <p className={styles.cardUsage}>{spec.usage}</p>
                </div>
                <Badge tone={key === "number" ? "cache" : "neutral"}>{ratioLabel}</Badge>
              </div>

              <svg
                aria-label={`${spec.label} unit step response curve`}
                className={styles.curveSvg}
                viewBox="0 0 280 56"
              >
                <line
                  stroke="rgba(255,255,255,0.14)"
                  strokeDasharray="3 3"
                  x1="0"
                  x2="280"
                  y1="19.4"
                  y2="19.4"
                />
                <path
                  d={curvePaths[key]}
                  fill="none"
                  stroke="var(--color-accent-teal)"
                  strokeLinecap="round"
                  strokeWidth="2"
                />
              </svg>

              <div className={styles.sliders}>
                <label className={styles.sliderRow}>
                  <span className={styles.sliderLabel}>Stiffness</span>
                  <input
                    aria-label={`${spec.label} stiffness`}
                    className={styles.range}
                    max={800}
                    min={80}
                    onChange={(e) => {
                      updateField(key, "stiffness", Number(e.target.value));
                    }}
                    step={10}
                    type="range"
                    value={spec.stiffness}
                  />
                  <span className={styles.sliderVal}>{spec.stiffness}</span>
                </label>
                <label className={styles.sliderRow}>
                  <span className={styles.sliderLabel}>Damping</span>
                  <input
                    aria-label={`${spec.label} damping`}
                    className={styles.range}
                    max={70}
                    min={10}
                    onChange={(e) => {
                      updateField(key, "damping", Number(e.target.value));
                    }}
                    step={0.25}
                    type="range"
                    value={spec.damping}
                  />
                  <span className={styles.sliderVal}>{spec.damping}</span>
                </label>
                <label className={styles.sliderRow}>
                  <span className={styles.sliderLabel}>Mass</span>
                  <input
                    aria-label={`${spec.label} mass`}
                    className={styles.range}
                    max={2.5}
                    min={0.4}
                    onChange={(e) => {
                      updateField(key, "mass", Number(e.target.value));
                    }}
                    step={0.05}
                    type="range"
                    value={spec.mass}
                  />
                  <span className={styles.sliderVal}>{spec.mass}</span>
                </label>
              </div>

              <div className={styles.stage}>
                <Button
                  onClick={() => {
                    setTargets((t) => ({ ...t, [key]: !t[key] }));
                  }}
                  variant="primary"
                >
                  Trigger {spec.key}
                </Button>
                {key === "number" ? (
                  <span className={styles.numberReadout} data-testid="lab-number-readout">
                    {numericVal} req
                  </span>
                ) : (
                  <div className={styles.track}>
                    <div
                      className={styles.puck}
                      style={{
                        transform: `translate3d(${(pucks[key] * 140).toFixed(1)}px, 0, 0)`,
                      }}
                    />
                  </div>
                )}
              </div>
            </GlassCard>
          );
        })}
      </div>

      <GlassCard tint="indigo">
        <div className={styles.cardHead}>
          <div>
            <h2 className={styles.cardTitle}>Orchestration & Stagger Guardrail</h2>
            <p className={styles.cardUsage}>
              Parents lead children by {FIXED_TIMINGS.parentLeadMs} ms; groups stagger at{" "}
              {FIXED_TIMINGS.staggerMs} ms up to {FIXED_TIMINGS.maxStaggerItems} items; tables get 0
              ms stagger.
            </p>
          </div>
          <Button
            onClick={() => {
              setStaggerWaveActive((v) => !v);
            }}
            variant="ghost"
          >
            Toggle wave
          </Button>
        </div>
        <div className={styles.orchestrationRow}>
          {Array.from({ length: 10 }, (_, idx) => {
            const delay = getStaggerDelayMs(idx, { childOfAnimatedParent: true });
            return (
              <div
                className={styles.staggerPill}
                key={idx}
                style={{
                  transitionDelay: `${String(delay)}ms`,
                  opacity: staggerWaveActive ? 1 : 0.35,
                  transform: staggerWaveActive ? "translate3d(0,0,0)" : "translate3d(0,8px,0)",
                }}
              >
                #{idx + 1} · {delay}ms
              </div>
            );
          })}
        </div>
      </GlassCard>
    </div>
  );
}
