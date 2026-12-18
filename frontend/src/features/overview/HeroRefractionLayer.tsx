import { useId } from "react";
import { useFrameBudget } from "../../lib/frameBudget";
import { useReducedMotion } from "../../lib/useMediaQuery";
import styles from "./HeroRefractionLayer.module.css";

/**
 * Decorative top-bezel glass refraction layer for the Overview hero surface.
 * Automatically disabled on reduced/off motion, low-end devices, save-data, or
 * FrameBudget tier step-down so text readability stays completely untouched.
 */
export function HeroRefractionLayer() {
  const uid = useId().replace(/:/g, "");
  const filterId = `oriel-hero-refract-${uid}`;
  const budget = useFrameBudget();
  const reducedMotion = useReducedMotion();

  if (reducedMotion || !budget.refraction) {
    return null;
  }

  return (
    <div aria-hidden="true" className={styles.wrap} data-testid="hero-refraction-layer">
      <svg className={styles.defs} height="0" width="0">
        <defs>
          <filter id={filterId} x="-5%" y="-15%" width="110%" height="130%">
            <feTurbulence
              baseFrequency="0.016 0.042"
              numOctaves={2}
              result="warp"
              seed={7}
              type="fractalNoise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="warp"
              scale={4}
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>
      <div className={styles.refractRim} style={{ filter: `url(#${filterId})` }} />
    </div>
  );
}
