import { Link, NavLink, Outlet, matchPath, useLocation } from "react-router-dom";
import { Badge, ErrorBoundary } from "../components";
import { useAuthCredentials } from "../lib/authStore";
import { getTimeGreeting } from "../lib/format";
import { useHealth } from "../lib/queries";
import { useGlidingIndicator } from "../lib/useGlidingIndicator";
import styles from "./AppShell.module.css";

interface NavItemSpec {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
}

const NAV_ITEMS: NavItemSpec[] = [
  { to: "/", label: "Overview", icon: "◈", end: true },
  { to: "/ask", label: "Ask", icon: "✦" },
  { to: "/log", label: "Log", icon: "☰" },
  { to: "/settings", label: "Settings", icon: "⚙" },
];

export function AppShell() {
  const health = useHealth();
  const creds = useAuthCredentials();
  const location = useLocation();
  const hasCreds = Boolean(creds.apiKey || creds.adminToken);

  const activeNavIndex = NAV_ITEMS.findIndex((item) =>
    Boolean(matchPath({ path: item.to, end: Boolean(item.end) }, location.pathname)),
  );
  const { containerRef, indicatorRef, setItemRef, hasIndicator, indicatorStyle } =
    useGlidingIndicator(activeNavIndex);

  const dotClass = health.isSuccess
    ? styles.dotOk
    : health.isError
      ? styles.dotError
      : styles.dotChecking;
  const healthText = health.isSuccess
    ? `Gateway ${health.data.status}`
    : health.isError
      ? "Gateway offline"
      : "Checking gateway";

  return (
    <div className={styles.layout}>
      <aside aria-label="Primary navigation" className={styles.rail}>
        <div className={styles.brandBlock}>
          <span className={styles.brandTitle}>⚡ LLM Gateway</span>
          <span className={styles.brandMeta}>Cache · Guard · Router</span>
        </div>

        <nav
          aria-label="Gateway views"
          className={styles.navList}
          data-has-indicator={hasIndicator ? "true" : "false"}
          ref={containerRef}
        >
          <span
            aria-hidden="true"
            className={styles.navIndicator}
            ref={indicatorRef}
            style={indicatorStyle}
          />
          {NAV_ITEMS.map((item, idx) => (
            <NavLink
              className={({ isActive }) =>
                isActive ? `${styles.navItem} ${styles.navItemActive}` : styles.navItem
              }
              end={item.end}
              key={item.to}
              ref={(el) => {
                setItemRef(idx, el);
              }}
              to={item.to}
            >
              <span aria-hidden="true" className={styles.navIcon}>
                {item.icon}
              </span>
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className={styles.railFooter}>
          <Link className={styles.designLink} to="/design">
            Design tokens &amp; kit →
          </Link>
        </div>
      </aside>

      <div className={styles.workspace}>
        <header className={styles.topBar}>
          <span className={styles.greeting}>{getTimeGreeting()},</span>
          <div className={styles.statusCluster}>
            <span className={styles.healthPill} role="status">
              <span aria-hidden="true" className={`${styles.statusDot} ${dotClass}`} />
              <span>{healthText}</span>
            </span>
            {hasCreds && <Badge tone="cache">Token set</Badge>}
          </div>
        </header>

        <main className={styles.content}>
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
