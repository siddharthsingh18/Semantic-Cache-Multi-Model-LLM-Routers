import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Badge,
  BrandLockup,
  BrandMark,
  Button,
  Chip,
  ChipGroup,
  EmptyState,
  ErrorState,
  GlassCard,
  HeadlineReveal,
  Input,
  OdometerCounter,
  SendStopButton,
  Skeleton,
  Spinner,
  StateIllustration,
  Switch,
  Tabs,
  TextArea,
  Toast,
  Tooltip,
} from "../../components";
import { BrandSheetSection } from "./BrandSheetSection";
import styles from "./DesignPage.module.css";

interface TokenSpec {
  name: string;
  label: string;
}

const SURFACE_COLORS: TokenSpec[] = [
  { name: "--color-bg-canvas", label: "deep obsidian canvas" },
  { name: "--color-bg-elevated", label: "elevated obsidian" },
  { name: "--color-bg-glass-fallback", label: "solid fallback (no backdrop-filter)" },
  { name: "--color-bg-surface", label: "frosted glass card" },
  { name: "--color-bg-surface-hover", label: "glass card hover" },
  { name: "--color-bg-surface-subtle", label: "nested glass well" },
  { name: "--color-bg-surface-contrast", label: "high-contrast focal panel" },
  { name: "--color-bg-pill", label: "pill control background" },
  { name: "--color-bg-pill-active", label: "active pill fill" },
];

const AURORA_AND_GRADIENTS: TokenSpec[] = [
  { name: "--color-aurora-violet", label: "aurora blob 1 (violet)" },
  { name: "--color-aurora-magenta", label: "aurora blob 2 (magenta)" },
  { name: "--color-aurora-teal", label: "aurora blob 3 (teal)" },
  { name: "--gradient-card-violet", label: "violet to magenta surface" },
  { name: "--gradient-card-teal", label: "teal to sky surface" },
  { name: "--gradient-card-indigo", label: "indigo to purple surface" },
];

const ACCENT_AND_TEXT_COLORS: TokenSpec[] = [
  { name: "--color-text-primary", label: "primary text" },
  { name: "--color-text-secondary", label: "secondary text" },
  { name: "--color-text-muted", label: "muted caption text" },
  { name: "--color-accent-primary", label: "soft violet accent" },
  { name: "--color-accent-secondary", label: "magenta accent" },
  { name: "--color-accent-teal", label: "teal accent" },
  { name: "--color-tier-cache", label: "cache hit tier" },
  { name: "--color-tier-small", label: "small model tier" },
  { name: "--color-tier-large", label: "large model tier" },
  { name: "--color-status-success", label: "correct / healthy" },
  { name: "--color-status-warning", label: "slot guard block / caution" },
  { name: "--color-status-danger", label: "wrong hit / error" },
  { name: "--color-focus-ring", label: "keyboard focus outline" },
];

const BORDER_TOKENS: TokenSpec[] = [
  { name: "--color-border-subtle", label: "hairline divider" },
  { name: "--color-border-default", label: "card border" },
  { name: "--color-border-strong", label: "pill & input border" },
  { name: "--color-border-accent", label: "hover / active accent border" },
];

const TYPE_SIZES: Array<{ name: string; label: string; isDisplay?: boolean }> = [
  { name: "--font-size-4xl", label: "hero display (clamp 36px → 52px)", isDisplay: true },
  { name: "--font-size-3xl", label: "page title (clamp 30px → 40px)", isDisplay: true },
  { name: "--font-size-2xl", label: "section heading (clamp 24px → 30px)", isDisplay: true },
  { name: "--font-size-xl", label: "card title (clamp 20px → 24px)", isDisplay: true },
  { name: "--font-size-lg", label: "lead copy (clamp 18px → 20px)" },
  { name: "--font-size-base", label: "body base (clamp 16px → 17px)" },
  { name: "--font-size-sm", label: "UI default (clamp 14px → 15px)" },
  { name: "--font-size-xs", label: "label / chip (clamp 12px → 13px)" },
  { name: "--font-size-2xs", label: "micro mono (clamp 11px → 12px)" },
];

const SPACING_STEPS: TokenSpec[] = [
  { name: "--space-1", label: "0.25rem · 4px" },
  { name: "--space-2", label: "0.5rem · 8px" },
  { name: "--space-3", label: "0.75rem · 12px" },
  { name: "--space-4", label: "1rem · 16px" },
  { name: "--space-5", label: "1.25rem · 20px" },
  { name: "--space-6", label: "1.5rem · 24px" },
  { name: "--space-8", label: "2rem · 32px" },
  { name: "--space-10", label: "2.5rem · 40px" },
  { name: "--space-12", label: "3rem · 48px" },
];

const RADII: TokenSpec[] = [
  { name: "--radius-xs", label: "0.375rem · 6px" },
  { name: "--radius-sm", label: "0.625rem · 10px" },
  { name: "--radius-md", label: "0.875rem · 14px" },
  { name: "--radius-lg", label: "1.25rem · 20px" },
  { name: "--radius-card", label: "1.5rem · 24px (GlassCard)" },
  { name: "--radius-xl", label: "1.625rem · 26px" },
  { name: "--radius-pill", label: "9999px · pill" },
];

const SHADOWS: TokenSpec[] = [
  { name: "--shadow-sm", label: "card elevation 1" },
  { name: "--shadow-md", label: "card elevation 2" },
  { name: "--shadow-lg", label: "hero / modal elevation" },
  { name: "--shadow-glow-violet", label: "accent violet halo" },
  { name: "--shadow-card-neutral", label: "neutral tinted card shadow" },
  { name: "--shadow-card-violet", label: "violet tinted card shadow" },
  { name: "--shadow-card-teal", label: "teal tinted card shadow" },
  { name: "--shadow-card-indigo", label: "indigo tinted card shadow" },
  { name: "--shadow-pill-glow", label: "primary pill halo glow" },
  { name: "--shadow-inset-glass", label: "top rim + soft inner highlight" },
];

const LIGHT_DIRECTIONS: TokenSpec[] = [
  { name: "--light-ambient-angle", label: "top-down ambient key light" },
  { name: "--light-ambient-rim", label: "top specular edge rim" },
  { name: "--light-accent-color", label: "pointer accent spotlight fill" },
  { name: "--light-accent-border", label: "pointer accent border catchlight" },
  { name: "--color-glow-neutral", label: "neutral glow" },
  { name: "--color-glow-violet", label: "violet tint glow" },
  { name: "--color-glow-teal", label: "teal tint glow" },
  { name: "--color-glow-indigo", label: "indigo tint glow" },
  { name: "--color-glow-primary-pill", label: "primary CTA halo glow" },
  { name: "--color-glow-touch", label: "touch press soft glow" },
];

const BLURS: TokenSpec[] = [
  { name: "--blur-glass-sm", label: "12px · compact surface" },
  { name: "--blur-glass-md", label: "20px · standard card" },
  { name: "--blur-glass-lg", label: "32px · overlay" },
  { name: "--blur-glow-sm", label: "12px · primary halo blur" },
  { name: "--blur-glow-md", label: "24px · card spotlight blur" },
  { name: "--blur-glow-lg", label: "48px · ambient bloom blur" },
  { name: "--blur-aurora", label: "96px · aurora blobs" },
];

const DURATIONS: TokenSpec[] = [
  { name: "--duration-tap", label: "150ms · taps & press scale" },
  { name: "--duration-change", label: "300ms · state changes, rolls & morphs" },
  { name: "--duration-ui", label: "240ms · standard UI panels" },
  { name: "--duration-hero", label: "640ms · hero entrances & count-ups" },
  { name: "--duration-stagger", label: "60ms · card stagger step" },
  { name: "--duration-aurora-1", label: "64s · violet blob drift" },
  { name: "--duration-aurora-2", label: "76s · magenta blob drift" },
  { name: "--duration-aurora-3", label: "88s · teal blob drift" },
  { name: "--ease-standard", label: "cubic-bezier(0.22, 1, 0.36, 1)" },
  { name: "--ease-spring", label: "cubic-bezier(0.34, 1.56, 0.64, 1)" },
];

function useResolvedTokens(names: string[]): Record<string, string> {
  const [resolved, setResolved] = useState<Record<string, string>>({});

  useEffect(() => {
    const style = getComputedStyle(document.documentElement);
    const next: Record<string, string> = {};
    for (const name of names) {
      const val = style.getPropertyValue(name).trim();
      if (val) {
        next[name] = val;
      }
    }
    setResolved(next);
  }, [names]);

  return resolved;
}

const ALL_TOKEN_NAMES = [
  ...SURFACE_COLORS,
  ...AURORA_AND_GRADIENTS,
  ...ACCENT_AND_TEXT_COLORS,
  ...BORDER_TOKENS,
  ...LIGHT_DIRECTIONS,
  ...DURATIONS,
].map((t) => t.name);

export function DesignPage() {
  const [pulseActive, setPulseActive] = useState(false);
  const [cardTaps, setCardTaps] = useState(0);
  const [selectedChip, setSelectedChip] = useState("pro");
  const [activeTab, setActiveTab] = useState("overview");
  const [guardEnabled, setGuardEnabled] = useState(true);
  const [toastOpen, setToastOpen] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [sendRunning, setSendRunning] = useState(false);
  const [odometerValue, setOdometerValue] = useState(342);
  const [demoInput, setDemoInput] = useState("");
  const [demoInvalid, setDemoInvalid] = useState(false);
  const [demoShakeKey, setDemoShakeKey] = useState(0);

  const resolved = useResolvedTokens(ALL_TOKEN_NAMES);

  const handleRetryPreview = () => {
    setRetrying(true);
    window.setTimeout(() => {
      setRetrying(false);
    }, 600);
  };

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>Brand Identity &amp; Design System</p>
          <BrandLockup animated className={styles.brandHeaderLockup} size="sm" />
          <HeadlineReveal className={styles.title} text="LLM Gateway Design Tokens" />
          <p className={styles.lead}>
            Optical lens mark, heading serif wordmark, surface checks, favicons, obsidian frosted
            surfaces, and interactive component kit.
          </p>
        </div>
        <nav aria-label="Design system navigation" className={styles.navActions}>
          <Link className={styles.pillLink} to="/welcome">
            Landing page
          </Link>
          <Link className={styles.pillLink} to="/">
            ← Overview
          </Link>
        </nav>
      </header>

      <BrandSheetSection />

      <section aria-labelledby="tokens-colors" className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle} id="tokens-colors">
            Colours &amp; Gradients
          </h2>
          <span className={styles.sectionMeta}>src/styles/tokens.css</span>
        </div>

        <div>
          <h3 className={styles.groupLabel}>Canvas &amp; Glass Surfaces</h3>
          <div className={styles.colorGrid}>
            {SURFACE_COLORS.map((token) => (
              <div className={styles.swatchCard} key={token.name}>
                <div className={styles.swatchBox} style={{ background: `var(${token.name})` }} />
                <span className={styles.tokenName}>{token.name}</span>
                <span className={styles.tokenValue}>{resolved[token.name] || token.label}</span>
              </div>
            ))}
          </div>
        </div>

        <div>
          <h3 className={styles.groupLabel}>Aurora Blobs &amp; Card Gradients</h3>
          <div className={styles.colorGrid}>
            {AURORA_AND_GRADIENTS.map((token) => (
              <div className={styles.swatchCard} key={token.name}>
                <div className={styles.swatchBox} style={{ background: `var(${token.name})` }} />
                <span className={styles.tokenName}>{token.name}</span>
                <span className={styles.tokenValue}>{resolved[token.name] || token.label}</span>
              </div>
            ))}
          </div>
        </div>

        <div>
          <h3 className={styles.groupLabel}>Text, Tiers &amp; Semantic Accents</h3>
          <div className={styles.colorGrid}>
            {ACCENT_AND_TEXT_COLORS.map((token) => (
              <div className={styles.swatchCard} key={token.name}>
                <div className={styles.swatchBox} style={{ background: `var(${token.name})` }} />
                <span className={styles.tokenName}>{token.name}</span>
                <span className={styles.tokenValue}>{resolved[token.name] || token.label}</span>
              </div>
            ))}
          </div>
        </div>

        <div>
          <h3 className={styles.groupLabel}>Borders</h3>
          <div className={styles.colorGrid}>
            {BORDER_TOKENS.map((token) => (
              <div className={styles.swatchCard} key={token.name}>
                <div
                  className={styles.swatchBox}
                  style={{
                    borderWidth: "2px",
                    borderStyle: "solid",
                    borderColor: `var(${token.name})`,
                  }}
                />
                <span className={styles.tokenName}>{token.name}</span>
                <span className={styles.tokenValue}>{resolved[token.name] || token.label}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="tokens-type" className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle} id="tokens-type">
            Typography
          </h2>
          <span className={styles.sectionMeta}>
            Fraunces Variable (opsz, SOFT=50, WONK=0) + Inter · fluid clamp() · 4px baseline
          </span>
        </div>

        <div className={styles.typeList}>
          <div className={styles.typeRow}>
            <span className={styles.tokenName}>
              --font-display · weight 300 · tracking -0.03em · line-height 1.02
            </span>
            <p className={styles.specimenDisplay} style={{ fontSize: "var(--font-size-3xl)" }}>
              Semantic cache at millisecond speed, calibrated routing behind it.
            </p>
          </div>
          <div className={styles.typeRow}>
            <span className={styles.tokenName}>--font-sans · Inter</span>
            <p className={styles.specimenSans} style={{ fontSize: "var(--font-size-base)" }}>
              87% cache hit rate · 0 wrong slot swaps · p50 4 ms / p95 280 ms
            </p>
          </div>
          <div className={styles.typeRow}>
            <span className={styles.tokenName}>--font-mono · Metrics &amp; Identifiers</span>
            <p className={styles.specimenMono} style={{ fontSize: "var(--font-size-sm)" }}>
              P(hard)=0.184 · sim=0.942 · cache_reason=&quot;blocked by slot guard&quot;
            </p>
          </div>

          {TYPE_SIZES.map((t) => (
            <div className={styles.typeRow} key={t.name}>
              <span className={styles.tokenName}>
                {t.name} — {t.label}
              </span>
              <span
                className={t.isDisplay ? styles.specimenDisplay : styles.specimenSans}
                style={{ fontSize: `var(${t.name})` }}
              >
                Gateway Telemetry Specimen
              </span>
            </div>
          ))}
        </div>
      </section>

      <div className={styles.twoCol}>
        <section aria-labelledby="tokens-spacing" className={styles.section}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle} id="tokens-spacing">
              Spacing Scale
            </h2>
            <span className={styles.sectionMeta}>4px base</span>
          </div>
          <div className={styles.scaleList}>
            {SPACING_STEPS.map((s) => (
              <div className={styles.spaceRow} key={s.name}>
                <span className={styles.tokenName}>{s.name}</span>
                <div className={styles.spaceBarTrack}>
                  <div className={styles.spaceBarFill} style={{ width: `var(${s.name})` }} />
                </div>
                <span className={styles.tokenValue}>{s.label}</span>
              </div>
            ))}
          </div>
        </section>

        <section aria-labelledby="tokens-radii" className={styles.section}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle} id="tokens-radii">
              Radii
            </h2>
            <span className={styles.sectionMeta}>xs → pill</span>
          </div>
          <div className={styles.radiusGrid}>
            {RADII.map((r) => (
              <div
                className={styles.radiusCard}
                key={r.name}
                style={{ borderRadius: `var(${r.name})` }}
              >
                <span className={styles.tokenName}>{r.name}</span>
                <span className={styles.tokenValue}>{r.label}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section aria-labelledby="tokens-effects" className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle} id="tokens-effects">
            Shadows, Blurs &amp; Durations
          </h2>
          <span className={styles.sectionMeta}>
            webgl aurora · 50% scale · 30fps cap · reduced-motion aware
          </span>
        </div>

        <div>
          <h3 className={styles.groupLabel}>Shadows</h3>
          <div className={styles.effectsGrid}>
            {SHADOWS.map((sh) => (
              <div
                className={styles.effectCard}
                key={sh.name}
                style={{ boxShadow: `var(${sh.name})` }}
              >
                <span className={styles.tokenName}>{sh.name}</span>
                <span className={styles.tokenValue}>{sh.label}</span>
              </div>
            ))}
          </div>
        </div>

        <div>
          <h3 className={styles.groupLabel}>
            Light Model (Ambient Top &amp; Pointer Accent Glows)
          </h3>
          <div className={styles.effectsGrid}>
            {LIGHT_DIRECTIONS.map((tok) => (
              <div className={styles.swatchCard} key={tok.name}>
                <span className={styles.tokenName}>{tok.name}</span>
                <span className={styles.tokenValue}>{resolved[tok.name] || tok.label}</span>
              </div>
            ))}
          </div>
        </div>

        <div>
          <h3 className={styles.groupLabel}>Backdrop &amp; Glow Blur Radii</h3>
          <div className={styles.effectsGrid}>
            {BLURS.map((b) => (
              <div
                className={styles.effectCard}
                key={b.name}
                style={{ backdropFilter: `blur(var(${b.name}))` }}
              >
                <span className={styles.tokenName}>{b.name}</span>
                <span className={styles.tokenValue}>{b.label}</span>
              </div>
            ))}
          </div>
        </div>

        <div>
          <h3 className={styles.groupLabel}>Motion Durations &amp; Easing</h3>
          <div className={styles.effectsGrid}>
            {DURATIONS.map((d) => (
              <div className={styles.swatchCard} key={d.name}>
                <span className={styles.tokenName}>{d.name}</span>
                <span className={styles.tokenValue}>{resolved[d.name] || d.label}</span>
              </div>
            ))}
          </div>
        </div>

        <div>
          <button
            aria-pressed={pulseActive}
            className={styles.durationDemo}
            onClick={() => {
              setPulseActive((prev) => !prev);
            }}
            type="button"
          >
            <span>
              <strong className={styles.tokenName}>Interactive Motion &amp; Focus Check</strong>
              <br />
              <span className={styles.tokenValue}>
                Tab here to inspect focus ring; click/Enter to toggle duration preview.
              </span>
            </span>
            <span
              className={
                pulseActive
                  ? `${styles.durationDot} ${styles.durationDotActive}`
                  : styles.durationDot
              }
            />
          </button>
        </div>
      </section>

      <section aria-labelledby="component-kit" className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle} id="component-kit">
            Component Kit &amp; States
          </h2>
          <span className={styles.sectionMeta}>
            44px min touch targets · keyboard reachable · solid GlassCard fallback
          </span>
        </div>

        <div className={styles.kitStack}>
          <div>
            <h3 className={styles.groupLabel}>GlassCard (Neutral, Tints &amp; Pressable Tap)</h3>
            <div className={styles.kitCardsGrid}>
              <GlassCard>
                <strong className={styles.tokenName}>Neutral GlassCard</strong>
                <p className={styles.tokenValue}>24px radius with @supports solid fallback.</p>
              </GlassCard>
              <GlassCard tint="violet">
                <strong className={styles.tokenName}>Violet Tint</strong>
                <p className={styles.tokenValue}>Router &amp; reasoning emphasis surface.</p>
              </GlassCard>
              <GlassCard tint="teal">
                <strong className={styles.tokenName}>Teal Tint</strong>
                <p className={styles.tokenValue}>Semantic cache hit &amp; savings card.</p>
              </GlassCard>
              <GlassCard
                onClick={() => {
                  setCardTaps((n) => n + 1);
                }}
                pressable
                tint="indigo"
              >
                <strong className={styles.tokenName}>Pressable Indigo Card</strong>
                <p className={styles.tokenValue}>Tap or press Enter ({cardTaps} taps)</p>
              </GlassCard>
            </div>
            <div className={styles.stateRow} style={{ marginTop: "var(--space-3)" }}>
              <span className={styles.stateRowLabel}>card states</span>
              <GlassCard onClick={() => {}} pressable>
                Default
              </GlassCard>
              <GlassCard onClick={() => {}} pressable previewState="hover">
                Hover
              </GlassCard>
              <GlassCard onClick={() => {}} pressable previewState="pressed">
                Pressed
              </GlassCard>
              <GlassCard onClick={() => {}} pressable previewState="focus">
                Focus
              </GlassCard>
              <GlassCard disabled onClick={() => {}} pressable>
                Disabled
              </GlassCard>
              <GlassCard loading onClick={() => {}} pressable>
                Loading
              </GlassCard>
            </div>
          </div>

          <div>
            <h3 className={styles.groupLabel}>
              Button States (default, hover, pressed, focus, disabled, loading)
            </h3>
            <div className={styles.stateMatrix}>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>primary</span>
                <Button variant="primary">Default</Button>
                <Button previewState="hover" variant="primary">
                  Hover
                </Button>
                <Button previewState="pressed" variant="primary">
                  Pressed
                </Button>
                <Button previewState="focus" variant="primary">
                  Focus
                </Button>
                <Button disabled variant="primary">
                  Disabled
                </Button>
                <Button loading variant="primary">
                  Loading
                </Button>
              </div>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>ghost</span>
                <Button variant="ghost">Default</Button>
                <Button previewState="hover" variant="ghost">
                  Hover
                </Button>
                <Button previewState="pressed" variant="ghost">
                  Pressed
                </Button>
                <Button previewState="focus" variant="ghost">
                  Focus
                </Button>
                <Button disabled variant="ghost">
                  Disabled
                </Button>
                <Button loading variant="ghost">
                  Loading
                </Button>
              </div>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>icon</span>
                <Button aria-label="Icon default" variant="icon">
                  <BrandMark animated={false} decorative size={18} />
                </Button>
                <Button aria-label="Icon hover" previewState="hover" variant="icon">
                  <BrandMark animated={false} decorative size={18} />
                </Button>
                <Button aria-label="Icon pressed" previewState="pressed" variant="icon">
                  <BrandMark animated={false} decorative size={18} />
                </Button>
                <Button aria-label="Icon focus" previewState="focus" variant="icon">
                  <BrandMark animated={false} decorative size={18} />
                </Button>
                <Button aria-label="Icon disabled" disabled variant="icon">
                  <BrandMark animated={false} decorative size={18} />
                </Button>
                <Button aria-label="Icon loading" loading variant="icon">
                  <BrandMark animated={false} decorative size={18} />
                </Button>
              </div>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>send → stop</span>
                <SendStopButton
                  onSend={() => {
                    setSendRunning(true);
                  }}
                  onStop={() => {
                    setSendRunning(false);
                  }}
                  running={sendRunning}
                  submitForm={false}
                />
                <SendStopButton progress={0.65} running />
                <SendStopButton disabled running={false} />
              </div>
            </div>
          </div>

          <div>
            <h3 className={styles.groupLabel}>ChipGroup (sliding pill), Chip &amp; States</h3>
            <div className={styles.stateMatrix}>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>sliding pill</span>
                <ChipGroup
                  ariaLabel="Design sample chips"
                  items={[
                    { id: "pro", label: "Pro plan" },
                    { id: "team", label: "Team plan" },
                    { id: "sso", label: "SSO + 150 GB" },
                  ]}
                  onChange={setSelectedChip}
                  value={selectedChip}
                />
              </div>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>states</span>
                <Chip>Default</Chip>
                <Chip previewState="hover">Hover</Chip>
                <Chip previewState="pressed" selected>
                  Pressed
                </Chip>
                <Chip previewState="focus">Focus</Chip>
                <Chip disabled>Disabled</Chip>
                <Chip loading>Loading</Chip>
              </div>
            </div>
          </div>

          <div>
            <h3 className={styles.groupLabel}>
              Inputs &amp; TextArea (default, hover, pressed, focus, disabled, loading, invalid)
            </h3>
            <div className={styles.stateMatrix}>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>interactive</span>
                <Input
                  aria-label="Interactive validation test input"
                  invalid={demoInvalid}
                  onChange={(e) => {
                    setDemoInput(e.target.value);
                    if (demoInvalid && e.target.value.trim().length > 0) {
                      setDemoInvalid(false);
                    }
                  }}
                  placeholder="Leave blank and tap Validate to shake"
                  shakeKey={demoShakeKey}
                  value={demoInput}
                />
                <Button
                  onClick={() => {
                    if (!demoInput.trim()) {
                      setDemoInvalid(true);
                      setDemoShakeKey((k) => k + 1);
                    } else {
                      setDemoInvalid(false);
                    }
                  }}
                  variant="ghost"
                >
                  Validate
                </Button>
              </div>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>states</span>
                <Input aria-label="Input default" placeholder="Default" readOnly value="" />
                <Input
                  aria-label="Input hover"
                  placeholder="Hover"
                  previewState="hover"
                  readOnly
                  value=""
                />
                <Input
                  aria-label="Input pressed"
                  placeholder="Pressed"
                  previewState="pressed"
                  readOnly
                  value=""
                />
                <Input
                  aria-label="Input focus"
                  placeholder="Focus"
                  previewState="focus"
                  readOnly
                  value=""
                />
                <Input aria-label="Input disabled" disabled placeholder="Disabled" value="" />
                <Input aria-label="Input loading" loading placeholder="Loading" value="" />
                <Input
                  aria-label="Input invalid"
                  invalid
                  placeholder="Invalid"
                  readOnly
                  value="bad value"
                />
              </div>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>textarea</span>
                <TextArea
                  aria-label="TextArea focus state"
                  previewState="focus"
                  readOnly
                  rows={2}
                  value="Growing focus glow on textarea"
                />
              </div>
            </div>
          </div>

          <div>
            <h3 className={styles.groupLabel}>Odometer Counters (rolling digit reels)</h3>
            <div className={styles.stateMatrix}>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>live roll</span>
                <OdometerCounter
                  className={styles.specimenDisplay}
                  data-testid="design-odometer"
                  value={String(odometerValue)}
                />
                <Button
                  onClick={() => {
                    setOdometerValue((v) => v + 17);
                  }}
                  variant="ghost"
                >
                  +17 requests
                </Button>
                <Button
                  onClick={() => {
                    setOdometerValue((v) => Math.max(0, v - 9));
                  }}
                  variant="ghost"
                >
                  -9 requests
                </Button>
              </div>
            </div>
          </div>

          <div>
            <h3 className={styles.groupLabel}>Tabs (Arrow / Home / End keyboard navigation)</h3>
            <Tabs
              ariaLabel="Design preview tabs"
              items={[
                {
                  id: "overview",
                  label: "Overview",
                  panel: (
                    <GlassCard>
                      <span className={styles.tokenValue}>
                        Overview panel — use Left/Right/Home/End keys on the tablist.
                      </span>
                    </GlassCard>
                  ),
                },
                {
                  id: "cache",
                  label: "Semantic Cache",
                  panel: (
                    <GlassCard tint="teal">
                      <span className={styles.tokenValue}>
                        Cache panel — threshold 0.80 with YAML slot guard active.
                      </span>
                    </GlassCard>
                  ),
                },
                {
                  id: "router",
                  label: "Router",
                  panel: (
                    <GlassCard tint="violet">
                      <span className={styles.tokenValue}>
                        Router panel — calibrated P(hard) logistic regression.
                      </span>
                    </GlassCard>
                  ),
                },
                {
                  id: "locked",
                  label: "Disabled",
                  disabled: true,
                  panel: null,
                },
              ]}
              onChange={setActiveTab}
              value={activeTab}
            />
          </div>

          <div>
            <h3 className={styles.groupLabel}>Switch &amp; States</h3>
            <div className={styles.stateMatrix}>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>interactive</span>
                <Switch
                  checked={guardEnabled}
                  label={guardEnabled ? "Slot guard enabled" : "Slot guard disabled"}
                  onCheckedChange={setGuardEnabled}
                />
              </div>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>states</span>
                <Switch checked={false} label="Default" onCheckedChange={() => {}} />
                <Switch
                  checked={false}
                  label="Hover"
                  onCheckedChange={() => {}}
                  previewState="hover"
                />
                <Switch checked label="Pressed" onCheckedChange={() => {}} previewState="pressed" />
                <Switch
                  checked={false}
                  label="Focus"
                  onCheckedChange={() => {}}
                  previewState="focus"
                />
                <Switch checked disabled label="Disabled" onCheckedChange={() => {}} />
                <Switch checked loading label="Loading" onCheckedChange={() => {}} />
              </div>
            </div>
          </div>

          <div>
            <h3 className={styles.groupLabel}>Badge, Tooltip, Skeleton &amp; Spinner</h3>
            <div className={styles.stateMatrix}>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>badges</span>
                <Badge tone="neutral">neutral</Badge>
                <Badge tone="cache">cache</Badge>
                <Badge tone="small">small model</Badge>
                <Badge tone="large">large model</Badge>
                <Badge tone="success">✓ correct</Badge>
                <Badge tone="warning">guard blocked</Badge>
                <Badge tone="danger">✗ wrong hit</Badge>
              </div>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>tooltip</span>
                <Tooltip content="Blocks near-misses with mismatched plan or numeric slots.">
                  Slot guard info
                </Tooltip>
                <span className={styles.stateRowLabel}>spinners</span>
                <Spinner label="Small spinner" size="sm" />
                <Spinner label="Medium spinner" size="md" />
                <Spinner label="Large spinner" size="lg" />
              </div>
              <div className={styles.stateRow}>
                <span className={styles.stateRowLabel}>skeleton</span>
                <div className={styles.skeletonGroup}>
                  <BrandMark animated decorative loading size={36} />
                  <div className={styles.skeletonLines}>
                    <Skeleton variant="text" width="75%" />
                    <Skeleton variant="text" width="45%" />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div>
            <h3 className={styles.groupLabel}>Toast, EmptyState &amp; ErrorState</h3>
            <div className={styles.kitStack}>
              <div className={styles.inlineWrap}>
                {!toastOpen && (
                  <Button
                    onClick={() => {
                      setToastOpen(true);
                    }}
                    variant="ghost"
                  >
                    Show toast
                  </Button>
                )}
              </div>
              <Toast
                description="Simulated traffic replay finished with 0 wrong cache hits."
                onDismiss={() => {
                  setToastOpen(false);
                }}
                open={toastOpen}
                title="Replay complete"
                tone="success"
              />
              <div className={styles.illustrationShowcase}>
                <div className={styles.swatchCard}>
                  <StateIllustration kind="empty-dashboard" size={112} />
                  <span className={styles.tokenName}>empty-dashboard</span>
                </div>
                <div className={styles.swatchCard}>
                  <StateIllustration kind="empty-log" size={112} />
                  <span className={styles.tokenName}>empty-log</span>
                </div>
                <div className={styles.swatchCard}>
                  <StateIllustration kind="offline" size={112} />
                  <span className={styles.tokenName}>offline</span>
                </div>
                <div className={styles.swatchCard}>
                  <StateIllustration kind="server-error" size={112} />
                  <span className={styles.tokenName}>server-error</span>
                </div>
                <div className={styles.swatchCard}>
                  <StateIllustration kind="unauthorised" size={112} />
                  <span className={styles.tokenName}>unauthorised</span>
                </div>
              </div>
              <div className={styles.twoCol}>
                <EmptyState
                  action={
                    <Button
                      onClick={() => {
                        setToastOpen(true);
                      }}
                      variant="primary"
                    >
                      Replay 300
                    </Button>
                  }
                  description="Send a prompt or replay 300 sample requests to inspect telemetry."
                  headingLevel="h4"
                  illustration="empty-dashboard"
                  title="No traffic yet"
                />
                <ErrorState
                  headingLevel="h4"
                  message="FastAPI backend unreachable at 127.0.0.1:8000."
                  onRetry={handleRetryPreview}
                  retrying={retrying}
                  title="Stats unavailable"
                />
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
