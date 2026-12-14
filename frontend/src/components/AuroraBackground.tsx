import { useDocumentVisible } from "../lib/useDocumentVisible";
import { useReducedMotion } from "../lib/useMediaQuery";
import styles from "./AuroraBackground.module.css";

export function AuroraBackground() {
  const visible = useDocumentVisible();
  const reducedMotion = useReducedMotion();

  const classes = [
    styles.backdrop,
    !visible ? styles.paused : "",
    reducedMotion ? styles.static : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      aria-hidden="true"
      className={classes}
      data-aurora-paused={!visible || reducedMotion ? "true" : "false"}
      data-reduced-motion={reducedMotion ? "true" : "false"}
      data-testid="aurora-background"
    >
      <div className={`${styles.orb} ${styles.violet}`} />
      <div className={`${styles.orb} ${styles.magenta}`} />
      <div className={`${styles.orb} ${styles.teal}`} />
    </div>
  );
}
