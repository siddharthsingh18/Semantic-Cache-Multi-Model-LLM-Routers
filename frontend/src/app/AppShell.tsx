import { Link, NavLink, Outlet } from "react-router-dom";
import { Badge, ErrorBoundary } from "../components";
import { useAuthCredentials } from "../lib/authStore";
import { getTimeGreeting } from "../lib/format";
import { useHealth } from "../lib/queries";
import styles from "./AppShell.module.css";

interface NavSpec {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
}

const NAV_ITEMS: NavSpec[] = [
  { to: "/", label: "Overview", icon: "◈", end: true },
  { to: "/ask", label: "Ask", icon: "✦" },
  { to: "/log", label: "Log", icon: "☰" },
  { to: "/settings", label: "Settings", icon: "⚙" },
];

export function AppShell() {
  const health = useHealth();
  const creds = useAuthCredentials();
  const hasCreds = Boolean(creds.apiKey.trim() || creds.adminToken.trim());

  const healthStatus = health.isError
    ? "offline"
    : health.data?.status === "ok"
      ? "live"
      : "checking";

  const dotClass =
    healthStatus === "live"
      ? styles.dotLive
      : healthStatus === "checking"
        ? styles.dotChecking
        : styles.dotOffline;

  return (
    <div className={styles.layout}>
      <a className={styles.skipLink} href="#main-content">
        Skip to main content
      </a>

      <aside aria-label="Primary navigation" className={styles.rail}>
        <div className={styles.brandBlock}>
          <span className={styles.brandTitle}>Oriel</span>
          <span className={styles.brandSub}>Cache · Guard · Router</span>
        </div>

        <nav aria-label="Gateway routes" className={styles.navList}>
          {NAV_ITEMS.map((item) => (
            <NavLink
              className={({ isActive }) =>
                [styles.navItem, isActive ? styles.navItemActive : ""].filter(Boolean).join(" ")
              }
              end={item.end}
              key={item.to}
              to={item.to}
            >
              <span aria-hidden="true" className={styles.navIcon}>
                {item.icon}
              </span>
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        {import.meta.env.DEV && (
          <div className={styles.designFooter}>
            <Link className={styles.designLink} to="/design">
              Design tokens →
            </Link>
          </div>
        )}
      </aside>

      <div className={styles.workspace}>
        <header className={styles.topBar}>
          <div className={styles.greetingBlock}>
            <span className={styles.brandMobile}>Oriel · LLM Gateway</span>
            <p className={styles.greeting}>{getTimeGreeting()}</p>
          </div>

          <div className={styles.statusRow}>
            <span
              aria-label={`Gateway health: ${healthStatus}`}
              className={styles.healthPill}
              data-testid="health-pill"
              role="status"
            >
              <span aria-hidden="true" className={`${styles.dot} ${dotClass}`} />
              <span>{healthStatus}</span>
            </span>
            {hasCreds && <Badge tone="cache">Auth set</Badge>}
          </div>
        </header>

        <main className={styles.content} id="main-content" tabIndex={-1}>
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
