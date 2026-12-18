import { Link, useLocation } from "react-router-dom";
import { BrandIllustration, GlassCard, PrismIcon } from "../../components";
import styles from "./NotFoundPage.module.css";

export function NotFoundPage() {
  const location = useLocation();

  return (
    <section aria-labelledby="notfound-heading" className={styles.page}>
      <GlassCard className={styles.card} tint="violet">
        <div className={styles.visual}>
          <BrandIllustration label="Route not found" size={96} variant="empty-dashboard" />
        </div>
        <div className={styles.copy}>
          <span className={styles.code}>404 · Unknown route</span>
          <h1 className={styles.heading} id="notfound-heading">
            This path isn&apos;t routed
          </h1>
          <p className={styles.description}>
            No console view exists at{" "}
            <code className={styles.path}>{location.pathname || "/"}</code>. Jump back to Overview
            or open another gateway workspace below.
          </p>
          <div className={styles.actions}>
            <Link className={styles.primaryLink} to="/">
              <PrismIcon name="overview" size={16} />
              <span>Return to Overview</span>
            </Link>
            <Link className={styles.secondaryLink} to="/ask">
              <PrismIcon name="ask" size={16} />
              <span>Ask gateway</span>
            </Link>
            <Link className={styles.secondaryLink} to="/log">
              <PrismIcon name="log" size={16} />
              <span>Request log</span>
            </Link>
          </div>
        </div>
      </GlassCard>
    </section>
  );
}
