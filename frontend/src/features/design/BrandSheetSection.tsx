import { useState } from "react";
import { Badge, BrandLockup, BrandMark, type BrandMarkVariant, Button } from "../../components";
import styles from "./DesignPage.module.css";

interface ConceptSpec {
  variant: BrandMarkVariant;
  code: string;
  name: string;
  selected?: boolean;
  rationale: string;
}

const SVG_CONCEPTS: ConceptSpec[] = [
  {
    variant: "biconvex",
    code: "Option A · Selected",
    name: "Biconvex Aperture Lens",
    selected: true,
    rationale:
      "Picked for originality and 16px legibility: five clean strokes avoid triangle/prism clichés, scale without muddying, and directly show one request refracted into cache (teal), small (indigo), and large (magenta).",
  },
  {
    variant: "slotted",
    code: "Option B",
    name: "Slotted Gate Ring",
    rationale:
      "Circular slot gate with an internal barrier line. Expressive for Slot Guard at hero sizes, but the inner notch and guard bar soften too closely around the ring at 16px favicon scale.",
  },
  {
    variant: "wedge",
    code: "Option C",
    name: "Planar Prism Wedge",
    rationale:
      "Beveled trapezoidal refractor prism. Separates outgoing beams sharply, though the hard faceted corners feel less cohesive beside our curved Fraunces display type and glass surfaces.",
  },
];

export function BrandSheetSection() {
  const [drawSeed, setDrawSeed] = useState(0);

  return (
    <section aria-labelledby="brand-identity" className={styles.section}>
      <div className={styles.sectionHeader}>
        <h2 className={styles.sectionTitle} id="brand-identity">
          Brand Identity &amp; Optical Lens System
        </h2>
        <span className={styles.sectionMeta}>1 stream → cache · small · large</span>
      </div>

      {/* 1. Three SVG Concepts + Selection Rationale */}
      <div>
        <h3 className={styles.groupLabel}>3 Conceptual SVG Marks &amp; Selection</h3>
        <div className={styles.brandConceptsGrid}>
          {SVG_CONCEPTS.map((concept) => (
            <div
              className={
                concept.selected
                  ? `${styles.brandConceptCard} ${styles.brandConceptSelected}`
                  : styles.brandConceptCard
              }
              key={concept.variant}
            >
              <div className={styles.brandConceptTop}>
                <span className={styles.tokenName}>{concept.code}</span>
                {concept.selected && <Badge tone="cache">Chosen mark</Badge>}
              </div>
              <div className={styles.brandPreviewStage}>
                <BrandMark
                  animated={Boolean(concept.selected)}
                  label={`${concept.name} preview`}
                  size={88}
                  variant={concept.variant}
                />
              </div>
              <h4 className={styles.brandSubheading}>{concept.name}</h4>
              <p className={styles.brandCopy}>{concept.rationale}</p>
            </div>
          ))}
        </div>
      </div>

      {/* 2. Animated 700ms Draw + Scale Check (16px vs 400px) */}
      <div>
        <div className={styles.brandActionRow}>
          <h3 className={styles.groupLabel}>
            Animated Draw (700ms + Light Sweep) &amp; 16px → 400px Scaling
          </h3>
          <Button
            onClick={() => {
              setDrawSeed((s) => s + 1);
            }}
            variant="ghost"
          >
            ↺ Replay 700ms draw
          </Button>
        </div>

        <div className={styles.scaleShowcaseGrid}>
          <div className={styles.scaleCardCompact}>
            <span className={styles.tokenName}>16px · favicon scale</span>
            <div className={styles.scaleStageSmall}>
              <BrandMark
                animated
                key={`16-${String(drawSeed)}`}
                label="16px brand mark"
                size={16}
              />
            </div>
            <span className={styles.scaleMeta}>
              4px gap clearance between all three refracted streams keeps 16×16 tab rendering crisp.
            </span>

            <span className={styles.tokenName} style={{ marginTop: "var(--space-3)" }}>
              64px · header &amp; empty-state scale
            </span>
            <div className={styles.scaleStageSmall}>
              <BrandMark
                animated
                key={`64-${String(drawSeed)}`}
                label="64px brand mark"
                size={64}
              />
            </div>
          </div>

          <div className={styles.scaleCardHero}>
            <span className={styles.tokenName}>400px · hero &amp; poster SVG</span>
            <div className={styles.scaleStage400}>
              <BrandMark
                animated
                className={styles.responsive400Mark}
                key={`400-${String(drawSeed)}`}
                label="400px optical lens showcase"
                size={400}
              />
            </div>
          </div>
        </div>
      </div>

      {/* 3. Surface Tests: Dark Obsidian, Aurora Glass & Pure White */}
      <div>
        <h3 className={styles.groupLabel}>Surface Contrasts · Dark, Aurora &amp; White</h3>
        <div className={styles.brandThreeCol}>
          <div className={`${styles.surfaceSpecimen} ${styles.surfaceDark}`}>
            <span className={styles.tokenName}>On Dark Obsidian (#090612)</span>
            <BrandMark animated={false} size={72} surface="dark" />
          </div>

          <div className={`${styles.surfaceSpecimen} ${styles.surfaceAurora}`}>
            <span className={styles.tokenName}>On Aurora Field Glass</span>
            <BrandMark animated={false} size={72} surface="aurora" />
          </div>

          <div className={`${styles.surfaceSpecimen} ${styles.surfaceWhite}`}>
            <span className={styles.surfaceWhiteLabel}>On Crisp White (#FFFFFF)</span>
            <BrandMark animated={false} size={72} surface="white" />
          </div>
        </div>
      </div>

      {/* 4. Heading Serif Wordmark, Horizontal & Stacked Lockups & Monochrome */}
      <div>
        <h3 className={styles.groupLabel}>
          Heading Serif Wordmark, Horizontal/Stacked Lockups &amp; Monochrome
        </h3>
        <div className={styles.lockupsGrid}>
          <div className={styles.lockupSpecimen}>
            <span className={styles.tokenName}>Horizontal lockup (color)</span>
            <BrandLockup
              animated={false}
              layout="horizontal"
              size="md"
              subtitle="Cache · Guard · Router"
            />
          </div>

          <div className={styles.lockupSpecimen}>
            <span className={styles.tokenName}>Stacked lockup (Fraunces serif)</span>
            <BrandLockup
              animated={false}
              layout="stacked"
              size="lg"
              subtitle="Semantic Cache & Cost-Aware Router"
            />
          </div>

          <div className={styles.lockupSpecimen}>
            <span className={styles.tokenName}>Monochrome · light on obsidian</span>
            <BrandLockup animated={false} layout="horizontal" size="md" tone="mono-light" />
          </div>

          <div className={`${styles.lockupSpecimen} ${styles.surfaceWhite}`}>
            <span className={styles.surfaceWhiteLabel}>Monochrome · dark on white</span>
            <BrandLockup
              animated={false}
              layout="horizontal"
              size="md"
              surface="white"
              tone="mono-dark"
            />
          </div>
        </div>
      </div>

      {/* 5. Favicons, App Icons & 1200x630 Social Card */}
      <div>
        <h3 className={styles.groupLabel}>
          Deliverables · Favicon Set (SVG, 32, 180, 512), Manifest &amp; 1200×630 Social Card
        </h3>
        <div className={styles.assetsRow}>
          <div className={styles.assetTile}>
            <img
              alt="SVG favicon"
              className={styles.assetImg}
              height={48}
              src="/favicon.svg"
              width={48}
            />
            <span className={styles.tokenName}>/favicon.svg</span>
            <span className={styles.tokenValue}>Scalable tab icon</span>
          </div>
          <div className={styles.assetTile}>
            <img
              alt="32x32 PNG favicon"
              className={styles.assetImg}
              height={32}
              src="/favicon-32x32.png"
              width={32}
            />
            <span className={styles.tokenName}>/favicon-32x32.png</span>
            <span className={styles.tokenValue}>32 × 32 PNG</span>
          </div>
          <div className={styles.assetTile}>
            <img
              alt="180x180 Apple touch icon"
              className={styles.assetImg}
              height={64}
              src="/apple-touch-icon.png"
              width={64}
            />
            <span className={styles.tokenName}>/apple-touch-icon.png</span>
            <span className={styles.tokenValue}>180 × 180 PNG</span>
          </div>
          <div className={styles.assetTile}>
            <img
              alt="512x512 Web Manifest icon"
              className={styles.assetImg}
              height={72}
              src="/icon-512.png"
              width={72}
            />
            <span className={styles.tokenName}>/icon-512.png</span>
            <span className={styles.tokenValue}>512 × 512 (manifest)</span>
          </div>
        </div>

        <div className={styles.socialCardFrame}>
          <div className={styles.socialCardMeta}>
            <span className={styles.tokenName}>/og-card.png</span>
            <span className={styles.tokenValue}>
              1200 × 630 Open Graph &amp; Twitter social card
            </span>
          </div>
          <img
            alt="LLM Gateway 1200 by 630 Open Graph social card"
            className={styles.socialCardImg}
            height={630}
            src="/og-card.png"
            width={1200}
          />
        </div>
      </div>
    </section>
  );
}
