import { type PointerEvent, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, BrandLockup, GlassCard, HeadlineReveal } from "../../components";
import { useFrameBudget, useRegisterAnimation } from "../../lib/frameBudget";
import { useReducedMotion } from "../../lib/useReducedMotion";
import { LensPrismStage } from "./LensPrismStage";
import { useCardTilt, useMagneticMotion } from "./useLandingEffects";
import styles from "./WelcomePage.module.css";
import {
  LANDING_FAQ,
  LANDING_FEATURES,
  type LandingFeatureSpec,
  SELF_HOSTED_OPTIONS,
  SIMULATED_BENCHMARK,
  STORY_STAGES,
} from "./welcomeData";

interface TiltFeatureCardProps {
  feature: LandingFeatureSpec;
  reducedMotion: boolean;
  index: number;
}

function TiltFeatureCard({ feature, reducedMotion, index }: TiltFeatureCardProps) {
  const { style, onPointerMove, onPointerLeave } = useCardTilt(reducedMotion, 5);
  const tint = feature.id === "cache" ? "teal" : feature.id === "guard" ? "indigo" : "violet";
  const badgeTone = feature.id === "cache" ? "cache" : feature.id === "guard" ? "warning" : "small";

  return (
    <GlassCard
      className={styles.featureCard}
      data-feature-card={feature.id}
      enterIndex={index}
      onPointerLeave={onPointerLeave}
      onPointerMove={onPointerMove}
      style={style}
      tint={tint}
    >
      <div className={styles.featureTop}>
        <span className={styles.featureEyebrow}>{feature.eyebrow}</span>
        <Badge tone={badgeTone}>{feature.metricBadge}</Badge>
      </div>
      <h3 className={styles.featureTitle}>{feature.title}</h3>
      <p className={styles.featureDesc}>{feature.description}</p>
      <div className={styles.featureStreamTag}>{feature.streamLabel}</div>
      <ul className={styles.featureList}>
        {feature.bullets.map((bullet) => (
          <li key={bullet}>{bullet}</li>
        ))}
      </ul>
    </GlassCard>
  );
}

export function WelcomePage() {
  const reducedMotion = useReducedMotion();
  const budget = useFrameBudget();
  const parallaxEnabled = !reducedMotion && budget.parallaxEnabled;
  const pageRef = useRef<HTMLDivElement>(null);
  const storySectionRef = useRef<HTMLElement>(null);

  useRegisterAnimation("welcome-scroll-story", !reducedMotion);

  const [activeStageIndex, setActiveStageIndex] = useState(0);
  const [heroOrbOffset, setHeroOrbOffset] = useState({ x: 0, y: 0 });
  const orbRafRef = useRef(0);

  const primaryMagnetic = useMagneticMotion(reducedMotion, 6);
  const secondaryMagnetic = useMagneticMotion(reducedMotion, 5);

  useEffect(() => {
    return () => {
      window.cancelAnimationFrame(orbRafRef.current);
    };
  }, []);

  const handleHeroPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (!parallaxEnabled) return;
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      !window.matchMedia("(hover: hover) and (pointer: fine)").matches
    ) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    const x = Math.max(-14, Math.min(14, nx * 14));
    const y = Math.max(-12, Math.min(12, ny * 12));

    window.cancelAnimationFrame(orbRafRef.current);
    orbRafRef.current = window.requestAnimationFrame(() => {
      setHeroOrbOffset({ x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) });
    });
  };

  const handleHeroPointerLeave = () => {
    window.cancelAnimationFrame(orbRafRef.current);
    setHeroOrbOffset({ x: 0, y: 0 });
  };

  useEffect(() => {
    const root = pageRef.current;
    const storySection = storySectionRef.current;
    if (!root || !storySection || reducedMotion) {
      return;
    }

    let cancelled = false;
    let ctx: { revert: () => void } | undefined;

    void Promise.all([import("gsap"), import("gsap/ScrollTrigger")]).then(
      ([{ default: gsap }, { ScrollTrigger }]) => {
        if (cancelled) return;
        gsap.registerPlugin(ScrollTrigger);

        ctx = gsap.context(() => {
          // Parallax atmospheric layers (composited transforms only)
          if (parallaxEnabled) {
            for (const layer of root.querySelectorAll<HTMLElement>("[data-parallax-speed]")) {
              const speed = Number(layer.dataset.parallaxSpeed ?? "0");
              if (!Number.isFinite(speed) || speed === 0) continue;
              gsap.to(layer, {
                y: speed,
                ease: "none",
                scrollTrigger: {
                  trigger: root,
                  start: "top top",
                  end: "bottom bottom",
                  scrub: true,
                },
              });
            }
          }

          // Masked display reveals on section titles (keep high legibility before trigger)
          for (const maskTarget of root.querySelectorAll<HTMLElement>("[data-masked-reveal]")) {
            gsap.from(maskTarget, {
              yPercent: 10,
              opacity: 0.92,
              duration: 0.55,
              ease: "power3.out",
              clearProps: "transform,opacity",
              scrollTrigger: {
                trigger: maskTarget,
                start: "top 92%",
                once: true,
              },
            });
          }

          // One pinned ScrollTrigger storytelling sequence: Cache -> Guard -> Router -> Model
          // (already gated above on !reducedMotion so Settings Motion: Full overrides OS reduce)
          ScrollTrigger.create({
            trigger: storySection,
            start: "top 72px",
            end: "+=1200",
            pin: true,
            scrub: 0.4,
            anticipatePin: 1,
            onUpdate: (self) => {
              const idx = Math.min(
                STORY_STAGES.length - 1,
                Math.floor(self.progress * STORY_STAGES.length),
              );
              setActiveStageIndex(idx);
            },
          });
        }, root);
      },
    );

    return () => {
      cancelled = true;
      ctx?.revert();
    };
  }, [reducedMotion, parallaxEnabled]);

  const activeStage = STORY_STAGES[activeStageIndex] ?? STORY_STAGES[0];
  const storyStreamCounts =
    activeStage.id === "cache"
      ? { cacheHits: 280, guardBlocks: 0, largeCalls: 5, requestRateRpm: 120 }
      : activeStage.id === "guard"
        ? { cacheHits: 40, guardBlocks: 180, largeCalls: 12, requestRateRpm: 140 }
        : activeStage.id === "router"
          ? { cacheHits: 120, guardBlocks: 20, largeCalls: 30, requestRateRpm: 110 }
          : { cacheHits: 261, guardBlocks: 14, largeCalls: 95, requestRateRpm: 130 };

  return (
    <div
      className={styles.page}
      data-reduced-motion={reducedMotion ? "true" : "false"}
      ref={pageRef}
    >
      {/* Parallax optical depth rings behind content */}
      <div
        aria-hidden="true"
        className={`${styles.parallaxOrb} ${styles.parallaxOrbTop}`}
        data-parallax-speed="-90"
      />
      <div
        aria-hidden="true"
        className={`${styles.parallaxOrb} ${styles.parallaxOrbMid}`}
        data-parallax-speed="70"
      />

      <header className={styles.topBar}>
        <div className={styles.topBarInner}>
          <Link className={styles.brandLink} to="/welcome">
            <BrandLockup animated size="sm" />
          </Link>

          <nav aria-label="Landing navigation" className={styles.navLinks}>
            <a className={styles.navAnchor} href="#features">
              Features
            </a>
            <a className={styles.navAnchor} href="#how-it-works">
              How it works
            </a>
            <a className={styles.navAnchor} href="#run-it-yourself">
              Self-host
            </a>
            <a className={styles.navAnchor} href="#faq">
              FAQ
            </a>
            <Link className={styles.navDashboardBtn} to="/">
              Dashboard
            </Link>
          </nav>
        </div>
      </header>

      <main className={styles.main} id="main-content" tabIndex={-1}>
        {/* 1. HERO SECTION */}
        <section
          aria-labelledby="welcome-hero-title"
          className={styles.heroSection}
          onPointerLeave={handleHeroPointerLeave}
          onPointerMove={handleHeroPointerMove}
        >
          <div className={styles.heroCopy}>
            <div className={styles.eyebrowRow}>
              <Badge tone="cache">Open Source · Simulated Benchmark</Badge>
              <span className={styles.simCaption}>
                Metrics from eval/results.json (simulated, 10 seeds ·{" "}
                {SIMULATED_BENCHMARK.nRequests.toLocaleString()} prompts)
              </span>
            </div>

            <HeadlineReveal
              className={styles.heroHeadline}
              id="welcome-hero-title"
              text="Cut LLM spend 90% without wrong answers."
            />

            <p className={styles.heroLead}>
              A self-hosted semantic cache, structural Slot Guard, and cost-aware router in front of
              your models—dropping simulated spend from{" "}
              <strong>{SIMULATED_BENCHMARK.baselineLarge.costPer1kUsd}/1k</strong> to{" "}
              <strong>{SIMULATED_BENCHMARK.routerCacheSlotGuard.costPer1kUsd}/1k</strong> at{" "}
              <strong>{SIMULATED_BENCHMARK.routerCacheSlotGuard.accuracyPct}</strong> accuracy and{" "}
              <strong>{SIMULATED_BENCHMARK.routerCacheSlotGuard.wrongCacheHits}</strong> wrong cache
              hits.
            </p>

            <div className={styles.heroActions}>
              <Link
                className={styles.ctaPrimary}
                onPointerLeave={primaryMagnetic.onPointerLeave}
                onPointerMove={primaryMagnetic.onPointerMove}
                style={primaryMagnetic.style}
                to="/"
              >
                <span>Open dashboard</span>
                <span aria-hidden="true">→</span>
              </Link>
              <Link
                className={styles.ctaSecondary}
                onPointerLeave={secondaryMagnetic.onPointerLeave}
                onPointerMove={secondaryMagnetic.onPointerMove}
                style={secondaryMagnetic.style}
                to="/ask"
              >
                <span>Inspect a prompt</span>
              </Link>
            </div>

            <dl aria-label="Simulated 10-seed benchmark summary" className={styles.heroMetrics}>
              <div className={styles.heroStat}>
                <dt>Simulated cost cut</dt>
                <dd>
                  <span className={styles.heroStatNum}>
                    {SIMULATED_BENCHMARK.baselineLarge.costPer1kUsd} →{" "}
                    {SIMULATED_BENCHMARK.routerCacheSlotGuard.costPer1kUsd}
                  </span>
                  <span className={styles.heroStatUnit}> / 1k</span>
                </dd>
              </div>
              <div className={styles.heroStat}>
                <dt>Simulated median latency</dt>
                <dd>
                  <span className={styles.heroStatNum}>4.1</span>
                  <span className={styles.heroStatUnit}> ms</span>
                </dd>
              </div>
              <div className={styles.heroStat}>
                <dt>Simulated wrong hits</dt>
                <dd>
                  <span className={styles.heroStatNum}>
                    {SIMULATED_BENCHMARK.routerCacheSlotGuard.wrongCacheHits}
                  </span>
                  <span className={styles.heroStatUnit}>
                    {" "}
                    vs {SIMULATED_BENCHMARK.routerCacheNoGuard.wrongCacheHitsMean} unguarded
                  </span>
                </dd>
              </div>
            </dl>
          </div>

          <div className={styles.heroLensWrap}>
            <LensPrismStage activeStream="all" orbOffset={heroOrbOffset} />
          </div>
        </section>

        {/* 2. FEATURES SECTION */}
        <section aria-labelledby="features-heading" className={styles.section} id="features">
          <div className={styles.sectionHeader}>
            <span className={styles.sectionKicker}>Three stages · One refractive pipeline</span>
            <h2 className={styles.sectionTitle} data-masked-reveal="true" id="features-heading">
              Cache the safe hits. Guard the near-misses. Route the rest.
            </h2>
            <p className={styles.sectionLead}>
              In our simulated {SIMULATED_BENCHMARK.nRequests.toLocaleString()}-request evaluation (
              {SIMULATED_BENCHMARK.nUniquePhrasings.toLocaleString()} unique phrasings,{" "}
              {String(SIMULATED_BENCHMARK.shareEasyPct)}% easy), naive vector caching cuts cost to{" "}
              {SIMULATED_BENCHMARK.routerCacheNoGuard.costPer1kUsd}/1k but corrupts accuracy to{" "}
              {SIMULATED_BENCHMARK.routerCacheNoGuard.accuracyPct}. Adding Slot Guard restores{" "}
              {SIMULATED_BENCHMARK.routerCacheSlotGuard.accuracyPct} simulated accuracy.
            </p>
          </div>

          <div className={styles.featuresGrid}>
            {LANDING_FEATURES.map((feature, index) => (
              <TiltFeatureCard
                feature={feature}
                index={index}
                key={feature.id}
                reducedMotion={reducedMotion}
              />
            ))}
          </div>
        </section>

        {/* 3. HOW IT WORKS — PINNED SCROLLTRIGGER STORY */}
        <section
          aria-labelledby="how-heading"
          className={styles.storySection}
          data-pinned={reducedMotion ? "false" : "true"}
          id="how-it-works"
          ref={storySectionRef}
        >
          <div className={styles.storyFrame}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionKicker}>
                Pinned Scroll Walkthrough · Cache → Guard → Router → Model
              </span>
              <h2 className={styles.sectionTitle} data-masked-reveal="true" id="how-heading">
                Follow a near-miss request through the lens
              </h2>
            </div>

            <div className={styles.storyGrid}>
              <div className={styles.storyControlsCol}>
                <div
                  aria-label="Request lifecycle stages"
                  className={styles.stageTabs}
                  role="tablist"
                >
                  {STORY_STAGES.map((stage, idx) => {
                    const selected = idx === activeStageIndex;
                    return (
                      <button
                        aria-selected={selected}
                        className={
                          selected ? `${styles.stageTab} ${styles.stageTabActive}` : styles.stageTab
                        }
                        key={stage.id}
                        onClick={() => {
                          setActiveStageIndex(idx);
                        }}
                        role="tab"
                        type="button"
                      >
                        <span className={styles.stageTabLabel}>{stage.step}</span>
                      </button>
                    );
                  })}
                </div>

                <GlassCard
                  aria-live="polite"
                  className={styles.storyNarrativeCard}
                  role="tabpanel"
                  tint={
                    activeStage.id === "cache"
                      ? "teal"
                      : activeStage.id === "guard"
                        ? "indigo"
                        : "violet"
                  }
                >
                  <div className={styles.storyCardTop}>
                    <span className={styles.featureEyebrow}>{activeStage.step}</span>
                    <Badge tone={activeStage.id === "guard" ? "warning" : "cache"}>
                      {activeStage.badge}
                    </Badge>
                  </div>
                  <h3 className={styles.storyCardTitle}>{activeStage.title}</h3>
                  <p className={styles.storyTelemetry}>{activeStage.telemetry}</p>
                  <p className={styles.storySummary}>{activeStage.summary}</p>
                </GlassCard>
              </div>

              <div className={styles.storyLensCol}>
                <LensPrismStage
                  activeStream={activeStage.id}
                  cacheHits={storyStreamCounts.cacheHits}
                  compact
                  guardBlocks={storyStreamCounts.guardBlocks}
                  interactiveOrb={false}
                  largeCalls={storyStreamCounts.largeCalls}
                  orbTestId="story-lens-orb"
                  requestRateRpm={storyStreamCounts.requestRateRpm}
                />
              </div>
            </div>
          </div>
        </section>

        {/* 4. PRICING — RUN IT YOURSELF */}
        <section aria-labelledby="pricing-heading" className={styles.section} id="run-it-yourself">
          <div className={styles.sectionHeader}>
            <span className={styles.sectionKicker}>Pricing · Free &amp; Self-Hosted</span>
            <h2 className={styles.sectionTitle} data-masked-reveal="true" id="pricing-heading">
              Run it yourself. Zero per-token markup.
            </h2>
            <p className={styles.sectionLead}>
              No hosted proxy fees, no SaaS seats, and no third-party prompt retention. Run locally
              in simulated mode with zero API keys or connect Ollama and OpenAI-compatible
              providers.
            </p>
          </div>

          <div className={styles.deployGrid}>
            {SELF_HOSTED_OPTIONS.map((option, idx) => (
              <GlassCard
                className={styles.deployCard}
                enterIndex={idx}
                key={option.id}
                tint={idx === 0 ? "violet" : "teal"}
              >
                <div className={styles.featureTop}>
                  <h3 className={styles.featureTitle}>{option.title}</h3>
                  <Badge tone={idx === 0 ? "cache" : "small"}>{option.badge}</Badge>
                </div>
                <p className={styles.featureDesc}>{option.description}</p>
                <pre className={styles.commandBlock}>
                  <code>{option.command}</code>
                </pre>
                <ul className={styles.featureList}>
                  {option.highlights.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </GlassCard>
            ))}
          </div>
        </section>

        {/* 5. FAQ SECTION */}
        <section aria-labelledby="faq-heading" className={styles.section} id="faq">
          <div className={styles.sectionHeader}>
            <span className={styles.sectionKicker}>FAQ · Simulated Benchmark Clarity</span>
            <h2 className={styles.sectionTitle} data-masked-reveal="true" id="faq-heading">
              Common <span className={styles.noWidow}>engineering questions</span>
            </h2>
          </div>

          <div className={styles.faqList}>
            {LANDING_FAQ.map((item) => (
              <details className={styles.faqItem} key={item.question}>
                <summary className={styles.faqSummary}>
                  <span>{item.question}</span>
                  <span aria-hidden="true" className={styles.faqChevron}>
                    +
                  </span>
                </summary>
                <p className={styles.faqAnswer}>{item.answer}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      {/* 6. FOOTER */}
      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerBrand}>
            <BrandLockup animated={false} size="sm" />
            <p className={styles.footerNote}>
              Open-source FastAPI semantic cache, Slot Guard &amp; cost-aware router. Performance
              figures shown on this page are simulated results from eval/results.json.
            </p>
          </div>

          <nav aria-label="Footer navigation" className={styles.footerLinks}>
            <Link className={styles.footerLink} to="/">
              Overview
            </Link>
            <Link className={styles.footerLink} to="/ask">
              Ask playground
            </Link>
            <Link className={styles.footerLink} to="/log">
              Request log
            </Link>
            <Link className={styles.footerLink} to="/settings">
              Settings
            </Link>
            <Link className={styles.footerLink} to="/design">
              Design tokens
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
