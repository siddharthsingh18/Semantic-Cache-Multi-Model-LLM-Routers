import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, Chip, GatewayOrb, GlassCard, Slider } from "../../components";
import defaultPresetJson from "../../components/orbPreset.json";
import { ORB_TIER_POINT_COUNTS, type OrbPreset, type OrbQualityTier } from "../../lib/orbMath";
import type { OrbEventType, OrbSignalEvent } from "../../lib/orbSignalsCore";
import styles from "./OrbLabPage.module.css";

interface SliderSpec {
  key: keyof Pick<
    OrbPreset,
    | "pointSize"
    | "noiseScale"
    | "noiseSpeed"
    | "wobble"
    | "breathRate"
    | "bloom"
    | "rippleSpeed"
    | "rippleWidth"
    | "rimStrength"
  >;
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
}

const SLIDERS: readonly SliderSpec[] = [
  { key: "pointSize", label: "Point size", min: 1.0, max: 5.0, step: 0.05, unit: "px" },
  { key: "noiseScale", label: "Noise scale", min: 0.5, max: 4.0, step: 0.05 },
  { key: "noiseSpeed", label: "Noise speed", min: 0.02, max: 0.4, step: 0.01 },
  { key: "wobble", label: "Surface wobble", min: 0.01, max: 0.2, step: 0.005 },
  { key: "breathRate", label: "Idle breath rate", min: 0.15, max: 1.4, step: 0.05, unit: "Hz" },
  { key: "bloom", label: "Bloom strength", min: 0, max: 1.0, step: 0.02 },
  { key: "rippleSpeed", label: "Ripple speed", min: 0.5, max: 5.0, step: 0.05 },
  { key: "rippleWidth", label: "Ripple width", min: 0.08, max: 0.6, step: 0.01 },
  { key: "rimStrength", label: "Rim strength", min: 0.3, max: 2.5, step: 0.05 },
];

const TIER_CHOICES: readonly ("auto" | OrbQualityTier)[] = ["auto", "high", "medium", "low"];
const PALETTE_KEYS: readonly (keyof OrbPreset["palette"])[] = [
  "violet",
  "magenta",
  "teal",
  "indigo",
  "amber",
];
const EVENT_ACTIONS: readonly { type: OrbEventType; label: string }[] = [
  { type: "cache_hit", label: "Cache hit" },
  { type: "guard_block", label: "Guard block" },
  { type: "large_call", label: "Large call" },
  { type: "error", label: "Error" },
];

export function OrbLabPage() {
  const [preset, setPreset] = useState<OrbPreset>(() => ({
    ...(defaultPresetJson as OrbPreset),
    palette: { ...(defaultPresetJson as OrbPreset).palette },
  }));
  const [requestRate, setRequestRate] = useState(4);
  const [hitRate, setHitRate] = useState(0.75);
  const [events, setEvents] = useState<readonly OrbSignalEvent[]>([]);
  const [nextEvId, setNextEvId] = useState(1);
  const [frameStats, setFrameStats] = useState<{
    frameMs: number;
    tier: OrbQualityTier;
    workerBacked: boolean;
  }>({ frameMs: 0, tier: "high", workerBacked: false });
  const [copied, setCopied] = useState(false);

  const presetJsonString = useMemo(() => `${JSON.stringify(preset, null, 2)}\n`, [preset]);

  const fireEvent = (type: OrbEventType) => {
    setEvents((prev) => [...prev.slice(-12), { id: nextEvId, type, ts: Date.now() }]);
    setNextEvId((n) => n + 1);
  };

  const copyPreset = () => {
    void navigator.clipboard?.writeText(presetJsonString).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  const downloadPreset = () => {
    const blob = new Blob([presetJsonString], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "orbPreset.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>GatewayOrb Studio (/lab/orb)</h1>
          <p>Tune point tier, shader uniforms, events, and export orbPreset.json (dev only).</p>
        </div>
        <Link to="/">Back to Overview</Link>
      </header>

      <div className={styles.grid}>
        <GlassCard className={styles.previewCard} tint="violet">
          <GatewayOrb
            events={events}
            hitRate={hitRate}
            onFrameStats={(s) => setFrameStats(s)}
            preset={preset}
            requestRate={requestRate}
            size={240}
          />
          <div className={styles.statsBar}>
            <Badge tone="neutral">{`${frameStats.frameMs.toFixed(2)} ms/frame`}</Badge>
            <Badge tone="cache">
              {`${frameStats.tier} (${ORB_TIER_POINT_COUNTS[frameStats.tier].toLocaleString()} pts)`}
            </Badge>
            <Badge tone="neutral">
              {frameStats.workerBacked ? "OffscreenCanvas" : "WebGL2 main"}
            </Badge>
          </div>
          <div className={styles.eventRow}>
            {EVENT_ACTIONS.map((ev) => (
              <Chip key={ev.type} onClick={() => fireEvent(ev.type)}>
                {ev.label}
              </Chip>
            ))}
          </div>
        </GlassCard>

        <GlassCard tint="neutral">
          <h2>Quality tier override & traffic</h2>
          <div className={styles.tierRow}>
            {TIER_CHOICES.map((tier) => (
              <Chip
                key={tier}
                onClick={() => setPreset((p) => ({ ...p, tierOverride: tier }))}
                selected={preset.tierOverride === tier}
              >
                {tier === "auto"
                  ? "Auto"
                  : `${tier} (${(ORB_TIER_POINT_COUNTS[tier] / 1000).toFixed(0)}k)`}
              </Chip>
            ))}
          </div>

          <div className={styles.controls} style={{ marginTop: "var(--space-4)" }}>
            <label>
              <span>Simulated rate: {requestRate.toFixed(1)} req/s</span>
              <Slider
                label="Simulated rate"
                max={60}
                min={0}
                onChange={setRequestRate}
                step={0.5}
                value={requestRate}
              />
            </label>
            <label>
              <span>Cache hit rate: {Math.round(hitRate * 100)}%</span>
              <Slider
                label="Cache hit rate"
                max={1}
                min={0}
                onChange={setHitRate}
                step={0.01}
                value={hitRate}
              />
            </label>
            {SLIDERS.map((s) => (
              <label key={s.key}>
                <span>
                  {s.label}: {preset[s.key].toFixed(2)} {s.unit ?? ""}
                </span>
                <Slider
                  label={s.label}
                  max={s.max}
                  min={s.min}
                  onChange={(v) => setPreset((p) => ({ ...p, [s.key]: v }))}
                  step={s.step}
                  value={preset[s.key]}
                />
              </label>
            ))}
          </div>

          <div className={styles.paletteRow}>
            {PALETTE_KEYS.map((key) => (
              <label className={styles.colorField} key={key}>
                <span>{key}</span>
                <input
                  aria-label={`Palette ${key}`}
                  className={styles.colorInput}
                  onChange={(e) =>
                    setPreset((p) => ({ ...p, palette: { ...p.palette, [key]: e.target.value } }))
                  }
                  type="color"
                  value={preset.palette[key]}
                />
              </label>
            ))}
          </div>

          <div className={styles.eventRow} style={{ marginTop: "var(--space-4)" }}>
            <Button onClick={copyPreset} variant="primary">
              {copied ? "Copied JSON" : "Copy preset JSON"}
            </Button>
            <Button onClick={downloadPreset} variant="ghost">
              Download orbPreset.json
            </Button>
            <Button onClick={() => setPreset(defaultPresetJson as OrbPreset)} variant="ghost">
              Reset defaults
            </Button>
          </div>
          <pre
            className={styles.jsonPre}
            data-testid="orb-preset-json"
            style={{ marginTop: "var(--space-3)" }}
          >
            {presetJsonString}
          </pre>
        </GlassCard>
      </div>
    </main>
  );
}
