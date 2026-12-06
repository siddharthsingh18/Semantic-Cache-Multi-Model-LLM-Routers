import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import styles from "./DesignPage.module.css";

interface TokenSpec {
  name: string;
  label: string;
}

const SURFACE_COLORS: TokenSpec[] = [
  { name: "--color-bg-canvas", label: "deep obsidian canvas" },
  { name: "--color-bg-elevated", label: "elevated obsidian" },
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
  { name: "--font-size-4xl", label: "hero display (3rem)", isDisplay: true },
  { name: "--font-size-3xl", label: "page title (2.25rem)", isDisplay: true },
  { name: "--font-size-2xl", label: "section heading (1.75rem)", isDisplay: true },
  { name: "--font-size-xl", label: "card title (1.375rem)", isDisplay: true },
  { name: "--font-size-lg", label: "lead copy (1.125rem)" },
  { name: "--font-size-base", label: "body base (1rem)" },
  { name: "--font-size-sm", label: "UI default (0.875rem)" },
  { name: "--font-size-xs", label: "label / chip (0.75rem)" },
  { name: "--font-size-2xs", label: "micro mono (0.6875rem)" },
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
  { name: "--radius-xl", label: "1.625rem · 26px" },
  { name: "--radius-pill", label: "9999px · pill" },
];

const SHADOWS: TokenSpec[] = [
  { name: "--shadow-sm", label: "card elevation 1" },
  { name: "--shadow-md", label: "card elevation 2" },
  { name: "--shadow-lg", label: "hero / modal elevation" },
  { name: "--shadow-glow-violet", label: "accent violet halo" },
  { name: "--shadow-inset-glass", label: "top glass highlight" },
];

const BLURS: TokenSpec[] = [
  { name: "--blur-glass-sm", label: "12px · compact surface" },
  { name: "--blur-glass-md", label: "20px · standard card" },
  { name: "--blur-glass-lg", label: "32px · overlay" },
  { name: "--blur-aurora", label: "96px · aurora blobs" },
];

const DURATIONS: TokenSpec[] = [
  { name: "--duration-fast", label: "150ms · hover / focus" },
  { name: "--duration-normal", label: "250ms · card / pill state" },
  { name: "--duration-slow", label: "450ms · meter / panel motion" },
  { name: "--duration-aurora-1", label: "64s · violet blob drift" },
  { name: "--duration-aurora-2", label: "76s · magenta blob drift" },
  { name: "--duration-aurora-3", label: "88s · teal blob drift" },
  { name: "--ease-standard", label: "cubic-bezier(0.22, 1, 0.36, 1)" },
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
  ...DURATIONS,
].map((t) => t.name);

export function DesignPage() {
  const [pulseActive, setPulseActive] = useState(false);
  const resolved = useResolvedTokens(ALL_TOKEN_NAMES);

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>Visual Foundation &amp; Design System</p>
          <h1 className={styles.title}>LLM Gateway Design Tokens</h1>
          <p className={styles.lead}>
            Dark obsidian canvas with drifting violet, magenta, and teal aurora fields, frosted
            bento surfaces, editorial Fraunces headings, and Inter UI typography.
          </p>
        </div>
        <nav aria-label="Design system navigation" className={styles.navActions}>
          <Link className={styles.pillLink} to="/">
            ← Back to home
          </Link>
        </nav>
      </header>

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
            Fraunces (300/400) + Inter (400/500/600), font-display: swap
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
          <span className={styles.sectionMeta}>transform-only aurora · reduced-motion aware</span>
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
          <h3 className={styles.groupLabel}>Backdrop Blurs</h3>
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
    </main>
  );
}
