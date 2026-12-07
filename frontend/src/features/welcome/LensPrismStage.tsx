import type { CSSProperties } from "react";
import { GatewayOrb } from "../../components";
import styles from "./WelcomePage.module.css";

export type LensActiveStream = "all" | "cache" | "guard" | "router" | "model";

export interface LensPrismStageProps {
  activeStream?: LensActiveStream;
  orbOffset?: { x: number; y: number };
  compact?: boolean;
  cacheHits?: number;
  guardBlocks?: number;
  largeCalls?: number;
  requestRateRpm?: number;
  orbTestId?: string;
}

/**
 * Optical lens metaphor: the Gateway Orb acts as a refractive prism splitting
 * incoming prompt traffic into verified cache, small-model, and large-model streams.
 */
export function LensPrismStage({
  activeStream = "all",
  orbOffset = { x: 0, y: 0 },
  compact = false,
  cacheHits = 261,
  guardBlocks = 14,
  largeCalls = 15,
  requestRateRpm = 90,
  orbTestId = "welcome-cursor-orb",
}: LensPrismStageProps) {
  const orbMotionStyle: CSSProperties = {
    transform: `translate3d(${String(orbOffset.x)}px, ${String(orbOffset.y)}px, 0)`,
  };

  const cacheActive = activeStream === "all" || activeStream === "cache";
  const smallActive =
    activeStream === "all" || activeStream === "guard" || activeStream === "router";
  const largeActive = activeStream === "all" || activeStream === "model";

  return (
    <div
      className={compact ? `${styles.lensStage} ${styles.lensStageCompact}` : styles.lensStage}
      data-active-stream={activeStream}
      data-testid="lens-prism-stage"
    >
      <svg
        aria-hidden="true"
        className={styles.lensBeamsSvg}
        preserveAspectRatio="none"
        viewBox="0 0 640 280"
      >
        {/* Incoming white-violet prompt ray entering the lens */}
        <path className={styles.beamIncoming} d="M 10,140 C 110,140 165,140 245,140" />

        {/* Refractive prism split streams leaving the Gateway Orb */}
        <path
          className={
            cacheActive
              ? `${styles.beamCache} ${styles.beamActive}`
              : `${styles.beamCache} ${styles.beamDim}`
          }
          d="M 390,136 C 468,128 518,46 630,42"
        />
        <path
          className={
            smallActive
              ? `${styles.beamSmall} ${styles.beamActive}`
              : `${styles.beamSmall} ${styles.beamDim}`
          }
          d="M 395,140 C 485,140 530,140 630,140"
        />
        <path
          className={
            largeActive
              ? `${styles.beamLarge} ${styles.beamActive}`
              : `${styles.beamLarge} ${styles.beamDim}`
          }
          d="M 390,144 C 468,152 518,234 630,238"
        />
      </svg>

      <div className={styles.lensInLabel} aria-hidden="true">
        <span className={styles.streamTag}>Incoming Prompt</span>
        <span className={styles.streamMeta}>/v1/chat/completions</span>
      </div>

      <div className={styles.lensOrbAnchor} data-testid={orbTestId} style={orbMotionStyle}>
        <div className={styles.lensRingOuter} aria-hidden="true" />
        <div className={styles.lensRingInner} aria-hidden="true" />
        <GatewayOrb
          cacheHits={cacheHits}
          className={styles.lensOrbSize}
          guardBlocks={guardBlocks}
          largeCalls={largeCalls}
          requestRateRpm={requestRateRpm}
        />
      </div>

      <div className={styles.lensOutList} aria-hidden="true">
        <div
          className={
            cacheActive
              ? `${styles.lensStreamCard} ${styles.streamCardCache}`
              : `${styles.lensStreamCard} ${styles.lensStreamDim}`
          }
        >
          <span className={styles.streamTitle}>Cache stream</span>
          <span className={styles.streamStat}>87.1% hits · 4.1 ms p50 (sim)</span>
        </div>

        <div
          className={
            smallActive
              ? `${styles.lensStreamCard} ${styles.streamCardSmall}`
              : `${styles.lensStreamCard} ${styles.lensStreamDim}`
          }
        >
          <span className={styles.streamTitle}>Small model</span>
          <span className={styles.streamStat}>
            {activeStream === "guard"
              ? "Guard deflected Pro≠Team (sim)"
              : "Calibrated easy queries"}
          </span>
        </div>

        <div
          className={
            largeActive
              ? `${styles.lensStreamCard} ${styles.streamCardLarge}`
              : `${styles.lensStreamCard} ${styles.lensStreamDim}`
          }
        >
          <span className={styles.streamTitle}>Large model</span>
          <span className={styles.streamStat}>Hard reasoning fallback</span>
        </div>
      </div>
    </div>
  );
}
