import { Link, NavLink, Outlet } from "react-router-dom";
import { Badge, ErrorBoundary, Spinner } from "../components";
import { useAuthCredentials } from "../lib/authStore";
import { useHealth } from "../lib/queries";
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

function timeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning.";
  if (hour < 18) return "Good afternoon.";
  return "Good evening.";
}

export function AppShell() {
  const health = useHealth();
  const creds = useAuthCredentials();
  const hasCreds = Boolean(creds.apiKey || creds.adminToken);

  return (
    <div className={styles.layout}>
      <aside aria-label="Primary navigation" className={styles.rail}>
        <div className={styles.brandBlock}>
          <span className={styles.brandTitle}>⚡ LLM Gateway</span>
          <span className={styles.brandMeta}>Cache · Guard · Router</span>
        </div>

        <nav aria-label="Gateway views" className={styles.navList}>
          {NAV_ITEMS.map((item) => (
            <NavLink
              className={({ isActive }) =>
                isActive ? `${styles.navItem} ${styles.navItemActive}` : styles.navItem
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

        <div className={styles.railFooter}>
          <Link className={styles.designLink} to="/design">
            Design tokens &amp; kit →
          </Link>
        </div>
      </aside>

      <div className={styles.workspace}>
        <header className={styles.greetingHeader}>
          <div className={styles.greetingText}>
            <p className={styles.eyebrow}>Semantic Cache &amp; Cost-Aware Routing</p>
            <h1 className={styles.heading}>{timeGreeting()} Gateway is standing by.</h1>
            <p className={styles.subtitle}>
              Monitor cache hits, slot guard protection, and calibrated model routing.
            </p>
          </div>
          <div className={styles.statusCluster}>
            {health.isPending && (
              <Badge tone="neutral">
                <Spinner decorative size="sm" /> Checking backend
              </Badge>
            )}
            {health.isSuccess && <Badge tone="success">Backend {health.data.status}</Badge>}
            {health.isError && <Badge tone="danger">Backend unreachable</Badge>}
            <Badge tone={hasCreds ? "cache" : "neutral"}>
              {hasCreds ? "In-memory token set" : "No auth headers"}
            </Badge>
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
