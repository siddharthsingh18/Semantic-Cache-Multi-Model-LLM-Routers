import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ALL_PRISM_ICONS,
  Badge,
  BrandIllustration,
  BrandLockup,
  BrandMark,
  Button,
  Chip,
  ChipGroup,
  type ControlPreviewState,
  EmptyState,
  ErrorState,
  GlassCard,
  OdometerCounter,
  PrismIcon,
  SendMorphButton,
  Skeleton,
  Spinner,
  Switch,
  Tabs,
  Toast,
  Tooltip,
} from "../../components";
import styles from "./DesignPage.module.css";

interface TokenSpec {
  name: string;
  label: string;
  value: string;
}

const COLOR_TOKENS: TokenSpec[] = [
  { name: "--color-bg-base", label: "Midnight Base", value: "#07050f" },
  { name: "--elev-base-fill", label: "Base Surface", value: "#120c26" },
  { name: "--elev-raised-fill", label: "Raised Glass", value: "rgba(14,10,28,0.74)" },
  { name: "--elev-overlay-fill", label: "Overlay Glass", value: "rgba(20,14,38,0.90)" },
  { name: "--color-accent-violet", label: "Violet (Small Tier)", value: "#7c5cff" },
  { name: "--color-accent-magenta", label: "Magenta Aurora", value: "#c15cff" },
  { name: "--color-accent-teal", label: "Teal (Cache Hit)", value: "#2dd4bf" },
  { name: "--color-accent-indigo", label: "Indigo (Large Tier)", value: "#5b6cff" },
  { name: "--color-accent-amber", label: "Amber (Guard Block)", value: "#fbbf24" },
  { name: "--color-accent-danger", label: "Danger (Error)", value: "#fb7185" },
  { name: "--color-text-primary", label: "Primary Text", value: "#f4f0ff" },
  { name: "--color-text-muted", label: "Muted Text", value: "#a79fc2" },
];

const TYPE_TOKENS: TokenSpec[] = [
  {
    name: "--type-display",
    label: "1 · Display (Fraunces 300)",
    value: "clamp(2.125rem..2.875rem) · hero & page h1",
  },
  {
    name: "--type-metric",
    label: "2 · Metric (Fraunces 300)",
    value: "clamp(1.5rem..1.75rem) · KPIs & donut",
  },
  {
    name: "--type-title",
    label: "3 · Title (Fraunces 300)",
    value: "clamp(1.1875rem..1.375rem) · cards & drawer",
  },
  { name: "--type-body", label: "4 · Body (Inter 400)", value: "15 px (0.9375rem) · 65ch measure" },
  {
    name: "--type-label",
    label: "5 · Label (Inter 500)",
    value: "13 px (0.8125rem) · controls & units",
  },
  {
    name: "--type-caption",
    label: "6 · Caption (Inter 400)",
    value: "12 px (0.75rem) · deltas & badges",
  },
  {
    name: "--type-mono",
    label: "7 · Mono (Tabular)",
    value: "12 px (0.75rem) · IDs, tables, JSON",
  },
];

const SPACING_TOKENS: TokenSpec[] = [
  { name: "--space-1", label: "4 px", value: "0.25rem" },
  { name: "--space-2", label: "8 px", value: "0.5rem" },
  { name: "--space-3", label: "12 px", value: "0.75rem" },
  { name: "--space-4", label: "16 px", value: "1rem" },
  { name: "--space-6", label: "24 px", value: "1.5rem" },
  { name: "--space-8", label: "32 px", value: "2rem" },
  { name: "--space-12", label: "48 px", value: "3rem" },
];

const RADIUS_TOKENS: TokenSpec[] = [
  { name: "--radius-sm", label: "Small (Tooltips / Cells)", value: "8px" },
  { name: "--radius-md", label: "Medium (Inputs / Tiles)", value: "16px" },
  { name: "--radius-lg", label: "Large (Cards & Pills)", value: "24px" },
  { name: "--border-subtle", label: "Subtle Border (1 of 2)", value: "1px hairline" },
  { name: "--border-emphasis", label: "Emphasis Border (2 of 2)", value: "1px active/focus" },
];

const BLUR_AND_SHADOW_TOKENS: TokenSpec[] = [
  { name: "--elev-base-border", label: "Base Elevation (0)", value: "matte · 0px blur" },
  { name: "--elev-raised-blur", label: "Raised Elevation (1)", value: "24px blur + top light" },
  { name: "--elev-overlay-blur", label: "Overlay Elevation (2)", value: "28px blur + deep shadow" },
  { name: "--blur-aurora", label: "Aurora Orb Blur", value: "96px" },
];

const DURATION_TOKENS: TokenSpec[] = [
  { name: "--duration-feedback", label: "Feedback (taps, hover, tooltip)", value: "150ms" },
  { name: "--duration-state", label: "State Change (switch, pill, toast)", value: "300ms" },
  { name: "--duration-orientation", label: "Orientation (routes, drawers)", value: "300ms" },
  { name: "--duration-delight", label: "Delight (hero lens, charts, mark)", value: "700ms" },
  {
    name: "--ease-out-expo",
    label: "Shared Purpose Curve",
    value: "cubic-bezier(0.22, 1, 0.36, 1)",
  },
  {
    name: "--duration-exit-change",
    label: "Exit Duration (60% of entrance)",
    value: "180ms / 420ms hero",
  },
  { name: "--duration-stagger", label: "Group Stagger (<= 8 items, 0 in tables)", value: "50ms" },
];

const CONTROL_STATES: ControlPreviewState[] = [
  "default",
  "hover",
  "pressed",
  "focus",
  "disabled",
  "loading",
];

export function DesignPage() {
  const [chipSelected, setChipSelected] = useState(true);
  const [chipGroupVal, setChipGroupVal] = useState<"all" | "cache" | "small" | "large">("cache");
  const [activeTab, setActiveTab] = useState("overview");
  const [guardOn, setGuardOn] = useState(true);
  const [toastOpen, setToastOpen] = useState(false);
  const [cardTaps, setCardTaps] = useState(0);
  const [morphPending, setMorphPending] = useState(false);
  const [odoCount, setOdoCount] = useState(142);
  const [demoInvalid, setDemoInvalid] = useState(false);

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>Dev Only · Design System</span>
          <h1 className={styles.title}>Oriel Design Tokens &amp; Kit</h1>
          <p className={styles.subtitle}>
            Every colour, spacing step, radius, font size, blur, shadow, duration, and UI primitive
            used across the Oriel Gateway console.
          </p>
        </div>
        <Link className={styles.backLink} to="/">
          <PrismIcon interactive name="back" size={16} />
          <span>Back to Overview</span>
        </Link>
      </header>

      <section aria-labelledby="tokens-brand" className={styles.section}>
        <h2 className={styles.sectionTitle} id="tokens-brand">
          Brand Sheet — Oriel Prism Lens
        </h2>
        <p className={styles.subtitle}>
          Three original geometric concepts showing one prompt stream split into cache (teal), small
          (violet), and large (indigo). Picked <strong>Facet</strong> for crisp 16 px stroke
          separation alongside scalable refraction at 400 px.
        </p>

        <div className={styles.brandGrid}>
          <div className={`${styles.brandTile} ${styles.brandTileSelected}`}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <strong>Option A · Facet (Picked)</strong>
              <Badge tone="cache">Selected</Badge>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-4)" }}>
              <BrandMark label="Facet mark 16 px" size={16} variant="facet" />
              <BrandMark label="Facet mark 48 px" size={48} variant="facet" />
            </div>
            <span className={styles.tokenValue}>
              Best low-px silhouette + clear 3-lane arc divergence with central teal guard node.
            </span>
          </div>

          <div className={styles.brandTile}>
            <strong>Option B · Monolith</strong>
            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-4)" }}>
              <BrandMark animate={false} label="Monolith 16 px" size={16} variant="monolith" />
              <BrandMark animate={false} label="Monolith 48 px" size={48} variant="monolith" />
            </div>
            <span className={styles.tokenValue}>
              Architectural diamond prism; slightly denser vertices around acute corners at 16 px.
            </span>
          </div>

          <div className={styles.brandTile}>
            <strong>Option C · Aperture</strong>
            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-4)" }}>
              <BrandMark animate={false} label="Aperture 16 px" size={16} variant="aperture" />
              <BrandMark animate={false} label="Aperture 48 px" size={48} variant="aperture" />
            </div>
            <span className={styles.tokenValue}>
              Full circular iris with tangential lanes; slightly softer focal anchor at small sizes.
            </span>
          </div>
        </div>

        <h3 style={{ fontSize: "var(--type-title)" }}>
          Backgrounds &amp; Scale Checks (16 px / 64 px / 400 px)
        </h3>
        <div className={styles.brandGrid}>
          <div className={`${styles.surfaceCheck} ${styles.surfaceDark}`}>
            <BrandLockup animate={false} layout="horizontal" size="md" tone="gradient" />
            <BrandMark animate={false} label="Dark 16 px" size={16} />
          </div>
          <div className={`${styles.surfaceCheck} ${styles.surfaceAurora}`}>
            <BrandLockup layout="stacked" size="md" tone="gradient" />
            <BrandMark label="Aurora 16 px" size={16} />
          </div>
          <div className={`${styles.surfaceCheck} ${styles.surfaceLight}`}>
            <BrandLockup animate={false} layout="horizontal" size="md" tone="mono-dark" />
            <BrandMark animate={false} label="White monochrome 16 px" size={16} tone="mono-dark" />
          </div>
        </div>

        <div
          className={`${styles.surfaceCheck} ${styles.surfaceDark}`}
          style={{ overflowX: "auto" }}
        >
          <div>
            <span className={styles.tokenValue}>
              400 px Hero Specimen (Animated 700 ms draw-in)
            </span>
          </div>
          <BrandMark label="Oriel 400 px hero mark" size={400} variant="facet" />
        </div>

        <h3 style={{ fontSize: "var(--type-title)" }}>
          Favicons, Manifest &amp; 1200x630 Social Card
        </h3>
        <div
          style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--space-4)" }}
        >
          <img alt="SVG favicon" decoding="async" height={32} src="/favicon.svg" width={32} />
          <img
            alt="PNG 32x32 favicon"
            decoding="async"
            height={32}
            src="/favicon-32x32.png"
            width={32}
          />
          <img
            alt="Apple touch icon 180px"
            decoding="async"
            height={45}
            src="/apple-touch-icon.png"
            width={45}
          />
          <img
            alt="Manifest icon 512px"
            decoding="async"
            height={64}
            src="/icon-512.png"
            width={64}
          />
          <img
            alt="Oriel 1200x630 Open Graph card"
            className={styles.ogPreview}
            decoding="async"
            height={315}
            src="/og-card.png"
            width={600}
          />
        </div>
      </section>

      <section aria-labelledby="tokens-colors" className={styles.section}>
        <h2 className={styles.sectionTitle} id="tokens-colors">
          Colors
        </h2>
        <div className={styles.tokenGrid}>
          {COLOR_TOKENS.map((t) => (
            <div className={styles.tokenCard} key={t.name}>
              <span
                aria-hidden="true"
                className={styles.swatch}
                style={{ background: `var(${t.name})` }}
              />
              <div className={styles.tokenMeta}>
                <span className={styles.tokenName}>{t.name}</span>
                <span className={styles.tokenValue}>
                  {t.label} · {t.value}
                </span>
              </div>
            </div>
          ))}
        </div>

        <h3 style={{ fontSize: "var(--type-title)", marginTop: "var(--space-2)" }}>
          Fraunces Variable Axes Comparison (Selected: SOFT 45 · WONK 1 on Display)
        </h3>
        <div className={styles.typeStack}>
          {[
            {
              label: 'Selected Display ("opsz" 72, "SOFT" 45, "WONK" 1)',
              axes: '"opsz" 72, "SOFT" 45, "WONK" 1',
            },
            {
              label: 'Crisp Technical ("opsz" 72, "SOFT" 0, "WONK" 0)',
              axes: '"opsz" 72, "SOFT" 0, "WONK" 0',
            },
            {
              label: 'Soft Organic ("opsz" 72, "SOFT" 100, "WONK" 1)',
              axes: '"opsz" 72, "SOFT" 100, "WONK" 1',
            },
          ].map((preset) => (
            <div className={styles.typeRow} key={preset.label}>
              <span
                style={{
                  fontFamily: "var(--font-serif)",
                  fontWeight: 300,
                  fontSize: "var(--type-metric)",
                  fontVariationSettings: preset.axes,
                }}
              >
                Spend less. Filter cleanly.
              </span>
              <span className={styles.tokenName}>{preset.label}</span>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="tokens-typography" className={styles.section}>
        <h2 className={styles.sectionTitle} id="tokens-typography">
          Typography
        </h2>
        <div className={styles.typeStack}>
          {TYPE_TOKENS.map((t) => (
            <div className={styles.typeRow} key={t.name}>
              <span
                style={{
                  fontFamily:
                    t.name.includes("4xl") || t.name.includes("3xl") || t.name.includes("xl")
                      ? "var(--font-serif)"
                      : "var(--font-sans)",
                  fontWeight:
                    t.name.includes("4xl") || t.name.includes("3xl") || t.name.includes("xl")
                      ? "var(--font-weight-light)"
                      : "var(--font-weight-regular)",
                  fontSize: `var(${t.name})`,
                }}
              >
                {t.label}
              </span>
              <span className={styles.tokenName}>
                {t.name} ({t.value})
              </span>
            </div>
          ))}
        </div>

        <h3 style={{ fontSize: "var(--type-title)", marginTop: "var(--space-2)" }}>
          Fraunces Variable Axes Comparison (Selected: SOFT 45 · WONK 1 on Display)
        </h3>
        <div className={styles.typeStack}>
          {[
            {
              label: 'Selected Display ("opsz" 72, "SOFT" 45, "WONK" 1)',
              axes: '"opsz" 72, "SOFT" 45, "WONK" 1',
            },
            {
              label: 'Crisp Technical ("opsz" 72, "SOFT" 0, "WONK" 0)',
              axes: '"opsz" 72, "SOFT" 0, "WONK" 0',
            },
            {
              label: 'Soft Organic ("opsz" 72, "SOFT" 100, "WONK" 1)',
              axes: '"opsz" 72, "SOFT" 100, "WONK" 1',
            },
          ].map((preset) => (
            <div className={styles.typeRow} key={preset.label}>
              <span
                style={{
                  fontFamily: "var(--font-serif)",
                  fontWeight: 300,
                  fontSize: "var(--type-metric)",
                  fontVariationSettings: preset.axes,
                }}
              >
                Spend less. Filter cleanly.
              </span>
              <span className={styles.tokenName}>{preset.label}</span>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="tokens-spacing" className={styles.section}>
        <h2 className={styles.sectionTitle} id="tokens-spacing">
          Spacing Scale
        </h2>
        <div className={styles.spacingList}>
          {SPACING_TOKENS.map((t) => (
            <div className={styles.spacingRow} key={t.name}>
              <span className={styles.tokenName}>{t.name}</span>
              <div className={styles.spacingBar} style={{ width: `var(${t.name})` }} />
              <span className={styles.tokenValue}>{t.label}</span>
            </div>
          ))}
        </div>

        <h3 style={{ fontSize: "var(--type-title)", marginTop: "var(--space-2)" }}>
          Fraunces Variable Axes Comparison (Selected: SOFT 45 · WONK 1 on Display)
        </h3>
        <div className={styles.typeStack}>
          {[
            {
              label: 'Selected Display ("opsz" 72, "SOFT" 45, "WONK" 1)',
              axes: '"opsz" 72, "SOFT" 45, "WONK" 1',
            },
            {
              label: 'Crisp Technical ("opsz" 72, "SOFT" 0, "WONK" 0)',
              axes: '"opsz" 72, "SOFT" 0, "WONK" 0',
            },
            {
              label: 'Soft Organic ("opsz" 72, "SOFT" 100, "WONK" 1)',
              axes: '"opsz" 72, "SOFT" 100, "WONK" 1',
            },
          ].map((preset) => (
            <div className={styles.typeRow} key={preset.label}>
              <span
                style={{
                  fontFamily: "var(--font-serif)",
                  fontWeight: 300,
                  fontSize: "var(--type-metric)",
                  fontVariationSettings: preset.axes,
                }}
              >
                Spend less. Filter cleanly.
              </span>
              <span className={styles.tokenName}>{preset.label}</span>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="tokens-radii" className={styles.section}>
        <h2 className={styles.sectionTitle} id="tokens-radii">
          Radii, Blurs &amp; Shadows
        </h2>
        <div className={styles.tokenGrid}>
          {RADIUS_TOKENS.map((t) => (
            <div className={styles.tokenCard} key={t.name}>
              <span
                aria-hidden="true"
                className={styles.radiusBox}
                style={{ borderRadius: `var(${t.name})` }}
              />
              <div className={styles.tokenMeta}>
                <span className={styles.tokenName}>{t.name}</span>
                <span className={styles.tokenValue}>
                  {t.label} · {t.value}
                </span>
              </div>
            </div>
          ))}
          {BLUR_AND_SHADOW_TOKENS.map((t) => (
            <div
              className={styles.tokenCard}
              key={t.name}
              style={t.name.startsWith("--shadow") ? { boxShadow: `var(${t.name})` } : undefined}
            >
              <span
                aria-hidden="true"
                className={styles.blurBox}
                style={
                  t.name.startsWith("--blur")
                    ? { filter: `blur(calc(var(${t.name}) / 6))` }
                    : undefined
                }
              />
              <div className={styles.tokenMeta}>
                <span className={styles.tokenName}>{t.name}</span>
                <span className={styles.tokenValue}>
                  {t.label} · {t.value}
                </span>
              </div>
            </div>
          ))}
        </div>

        <h3 style={{ fontSize: "var(--type-title)", marginTop: "var(--space-2)" }}>
          Fraunces Variable Axes Comparison (Selected: SOFT 45 · WONK 1 on Display)
        </h3>
        <div className={styles.typeStack}>
          {[
            {
              label: 'Selected Display ("opsz" 72, "SOFT" 45, "WONK" 1)',
              axes: '"opsz" 72, "SOFT" 45, "WONK" 1',
            },
            {
              label: 'Crisp Technical ("opsz" 72, "SOFT" 0, "WONK" 0)',
              axes: '"opsz" 72, "SOFT" 0, "WONK" 0',
            },
            {
              label: 'Soft Organic ("opsz" 72, "SOFT" 100, "WONK" 1)',
              axes: '"opsz" 72, "SOFT" 100, "WONK" 1',
            },
          ].map((preset) => (
            <div className={styles.typeRow} key={preset.label}>
              <span
                style={{
                  fontFamily: "var(--font-serif)",
                  fontWeight: 300,
                  fontSize: "var(--type-metric)",
                  fontVariationSettings: preset.axes,
                }}
              >
                Spend less. Filter cleanly.
              </span>
              <span className={styles.tokenName}>{preset.label}</span>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="tokens-durations" className={styles.section}>
        <h2 className={styles.sectionTitle} id="tokens-durations">
          Motion Durations &amp; Easing
        </h2>
        <div className={styles.tokenGrid}>
          {DURATION_TOKENS.map((t) => (
            <div className={styles.tokenCard} key={t.name}>
              <div className={styles.tokenMeta}>
                <span className={styles.tokenName}>{t.name}</span>
                <span className={styles.tokenValue}>
                  {t.label} · {t.value}
                </span>
              </div>
            </div>
          ))}
        </div>

        <h3 style={{ fontSize: "var(--type-title)", marginTop: "var(--space-2)" }}>
          Fraunces Variable Axes Comparison (Selected: SOFT 45 · WONK 1 on Display)
        </h3>
        <div className={styles.typeStack}>
          {[
            {
              label: 'Selected Display ("opsz" 72, "SOFT" 45, "WONK" 1)',
              axes: '"opsz" 72, "SOFT" 45, "WONK" 1',
            },
            {
              label: 'Crisp Technical ("opsz" 72, "SOFT" 0, "WONK" 0)',
              axes: '"opsz" 72, "SOFT" 0, "WONK" 0',
            },
            {
              label: 'Soft Organic ("opsz" 72, "SOFT" 100, "WONK" 1)',
              axes: '"opsz" 72, "SOFT" 100, "WONK" 1',
            },
          ].map((preset) => (
            <div className={styles.typeRow} key={preset.label}>
              <span
                style={{
                  fontFamily: "var(--font-serif)",
                  fontWeight: 300,
                  fontSize: "var(--type-metric)",
                  fontVariationSettings: preset.axes,
                }}
              >
                Spend less. Filter cleanly.
              </span>
              <span className={styles.tokenName}>{preset.label}</span>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="kit-primitives" className={styles.section}>
        <h2 className={styles.sectionTitle} id="kit-primitives">
          Primitive UI Kit
        </h2>

        <div className={styles.tokenGrid}>
          <GlassCard tint="violet">Violet tint card</GlassCard>
          <GlassCard tint="teal">Teal tint card</GlassCard>
          <GlassCard
            onClick={() => {
              setCardTaps((n) => n + 1);
            }}
            pressable
            tint="indigo"
          >
            Pressable indigo card ({cardTaps} taps)
          </GlassCard>
        </div>

        <div
          style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-3)", alignItems: "center" }}
        >
          <Button variant="primary">Primary pill</Button>
          <Button loading variant="primary">
            Loading
          </Button>
          <Button variant="ghost">Ghost button</Button>
          <Button disabled variant="ghost">
            Disabled
          </Button>
          <Button aria-label="Show toast" onClick={() => setToastOpen(true)} variant="icon">
            <PrismIcon interactive name="ask" size={18} />
          </Button>
          <Chip
            onClick={() => {
              setChipSelected((v) => !v);
            }}
            selected={chipSelected}
          >
            Semantic cache filter
          </Chip>
          <Switch checked={guardOn} label="Slot guard active" onCheckedChange={setGuardOn} />
          <Tooltip content="Near-miss hits are blocked before reaching callers.">
            <Button variant="ghost">Hover or focus for tooltip</Button>
          </Tooltip>
        </div>

        <div
          style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)", alignItems: "center" }}
        >
          <Badge tone="neutral">neutral</Badge>
          <Badge tone="cache">cache</Badge>
          <Badge tone="small">small</Badge>
          <Badge tone="large">large</Badge>
          <Badge tone="warning">blocked</Badge>
          <Badge tone="danger">error</Badge>
          <Spinner size="sm" />
          <Spinner size="md" />
          <Spinner size="lg" />
          <div style={{ width: "160px" }}>
            <Skeleton height="1rem" variant="text" />
          </div>
          <Skeleton height="36px" variant="circle" width="36px" />
        </div>

        <Tabs
          ariaLabel="Preview tabs"
          items={[
            { id: "overview", label: "Overview", panel: <p>Overview panel ready.</p> },
            { id: "cache", label: "Cache", panel: <p>Slot guard verified.</p> },
            { id: "disabled", label: "Disabled", disabled: true, panel: null },
            { id: "router", label: "Router", panel: <p>P(hard) threshold 0.50.</p> },
          ]}
          onChange={setActiveTab}
          value={activeTab}
        />

        <div className={styles.tokenGrid}>
          <EmptyState
            description="Send a prompt or replay traffic to inspect metrics."
            illustration="empty-dashboard"
            title="No traffic yet"
          />
          <ErrorState message="Sample gateway timeout error." onRetry={() => {}} />
        </div>

        <h3 style={{ fontSize: "var(--type-title)", marginTop: "var(--space-2)" }}>
          Prism Icon System (24 px Grid · 1.75 px Stroke)
        </h3>
        <div className={styles.tokenGrid} data-testid="design-prism-icons">
          {ALL_PRISM_ICONS.map((iconName) => (
            <div className={styles.tokenCard} key={iconName}>
              <PrismIcon interactive label={iconName} name={iconName} size={20} />
              <div className={styles.tokenMeta}>
                <span className={styles.tokenName}>{iconName}</span>
                <span className={styles.tokenValue}>24px prism stroke</span>
              </div>
            </div>
          ))}
        </div>

        <h3 style={{ fontSize: "var(--type-title)", marginTop: "var(--space-2)" }}>
          Original Brand Illustrations
        </h3>
        <div className={styles.brandGrid} data-testid="design-illustrations">
          {(
            [
              ["empty-dashboard", "Empty dashboard"],
              ["no-log-rows", "No log rows"],
              ["offline", "Offline / timeout"],
              ["server-error", "Server error"],
              ["unauthorised", "Unauthorised (401/403)"],
            ] as const
          ).map(([variant, caption]) => (
            <div className={styles.brandTile} key={variant}>
              <BrandIllustration size={80} variant={variant} />
              <span className={styles.tokenName}>{caption}</span>
            </div>
          ))}
        </div>

        <h3 style={{ fontSize: "var(--type-title)", marginTop: "var(--space-2)" }}>
          Interactive Control State Matrix &amp; Micro-Interactions
        </h3>

        <div className={styles.interactiveSandbox}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "var(--space-4)",
              alignItems: "center",
            }}
          >
            <ChipGroup
              ariaLabel="Design gliding chip demo"
              onChange={setChipGroupVal}
              options={[
                { value: "all", label: "All", count: 300 },
                { value: "cache", label: "Cache hits", count: 214 },
                { value: "small", label: "Small", count: 58 },
                { value: "large", label: "Large", count: 28 },
              ]}
              value={chipGroupVal}
            />
            <SendMorphButton
              onCancel={() => {
                setMorphPending(false);
              }}
              pending={morphPending}
            />
            <Button
              onClick={() => {
                setMorphPending((v) => !v);
                setOdoCount((n) => n + 79);
              }}
              variant="ghost"
            >
              Toggle Send/Stop + Roll ({<OdometerCounter value={String(odoCount)} />})
            </Button>
          </div>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "var(--space-3)",
              alignItems: "center",
            }}
          >
            <input
              aria-invalid={demoInvalid ? "true" : undefined}
              aria-label="Invalid shake demo field"
              className={styles.demoInput}
              data-invalid={demoInvalid ? "true" : undefined}
              defaultValue="focus glow & invalid shake"
              onAnimationEnd={() => {
                setDemoInvalid(false);
              }}
              type="text"
            />
            <Button
              onClick={() => {
                setDemoInvalid(false);
                window.requestAnimationFrame(() => {
                  setDemoInvalid(true);
                });
              }}
              variant="ghost"
            >
              Trigger 4 px invalid shake
            </Button>
          </div>
        </div>

        <div className={styles.stateMatrix} data-testid="control-state-matrix">
          {CONTROL_STATES.map((stateName) => (
            <div className={styles.stateCol} key={stateName}>
              <span className={styles.tokenName}>{stateName}</span>
              <Button previewState={stateName} variant="primary">
                Primary
              </Button>
              <Button previewState={stateName} variant="ghost">
                Ghost
              </Button>
              <Chip previewState={stateName} selected={stateName !== "disabled"}>
                Chip
              </Chip>
              <Switch
                checked={stateName === "hover" || stateName === "pressed"}
                label="Switch"
                onCheckedChange={() => {}}
                previewState={stateName}
              />
            </div>
          ))}
        </div>
      </section>

      <Toast
        action={{ label: "Undo", onClick: () => setToastOpen(false) }}
        description="Replay batch completed cleanly."
        onDismiss={() => setToastOpen(false)}
        open={toastOpen}
        title="Replay started"
        tone="success"
      />
    </main>
  );
}
