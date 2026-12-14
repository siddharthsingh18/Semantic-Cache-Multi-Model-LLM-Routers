import { type MouseEvent, useRef } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Badge, BrandLockup, BrandMark, ErrorBoundary } from "../components";
import { useAuthCredentials } from "../lib/authStore";
import { useConnectionStatus } from "../lib/connectionStore";
import { getTimeGreeting } from "../lib/format";
import { useHealth } from "../lib/queries";
import { useGlidingIndicator } from "../lib/useGlidingIndicator";
import { useTransition } from "../lib/useTransition";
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
  const conn = useConnectionStatus();
  const creds = useAuthCredentials();
  const location = useLocation();
  const navigate = useNavigate();
  const { startTransition, reducedMotion } = useTransition();
  const navListRef = useRef<HTMLElement | null>(null);
  const navItemRefs = useRef<Array<HTMLAnchorElement | null>>([]);
  const hasCreds = Boolean(creds.apiKey.trim() || creds.adminToken.trim());

  const activeNavIndex = NAV_ITEMS.findIndex((item) =>
    item.end ? location.pathname === item.to : location.pathname.startsWith(item.to),
  );
  const navIndicator = useGlidingIndicator(navItemRefs, navListRef, activeNavIndex, [
    location.pathname,
  ]);

  const handleNavClick = (event: MouseEvent<HTMLAnchorElement>, to: string) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey
    ) {
      return;
    }
    event.preventDefault();
    startTransition(() => {
      navigate(to);
    });
  };

  const healthStatus =
    conn.status === "live" && !health.isError && health.data?.status === "ok"
      ? "live"
      : conn.status === "offline"
        ? "offline"
        : "reconnecting";

  const dotClass =
    healthStatus === "live"
      ? styles.dotLive
      : healthStatus === "reconnecting"
        ? styles.dotChecking
        : styles.dotOffline;

  return (
    <div className={styles.layout}>
      <a className={styles.skipLink} href="#main-content">
        Skip to main content
      </a>

      <aside aria-label="Primary navigation" className={styles.rail}>
        <div className={styles.brandBlock}>
          <BrandLockup size="sm" tagline="Cache · Guard · Router" />
        </div>

        <nav aria-label="Gateway routes" className={styles.navList} ref={navListRef}>
          <span
            aria-hidden="true"
            className={styles.navIndicator}
            data-active-index={String(activeNavIndex)}
            data-testid="nav-gliding-indicator"
            style={
              reducedMotion
                ? navIndicator.style
                : { ...navIndicator.style, viewTransitionName: "nav-active-pill" }
            }
          />
          {NAV_ITEMS.map((item, idx) => (
            <NavLink
              className={({ isActive }) =>
                [styles.navItem, isActive ? styles.navItemActive : ""].filter(Boolean).join(" ")
              }
              end={item.end}
              key={item.to}
              onClick={(event) => {
                handleNavClick(event, item.to);
              }}
              ref={(el) => {
                navItemRefs.current[idx] = el;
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
            <span className={styles.brandMobile}>
              <BrandMark animate={false} size={16} />
              <span>Oriel · LLM Gateway</span>
            </span>
            <p className={styles.greeting}>{getTimeGreeting()}</p>
          </div>

          <div className={styles.statusRow}>
            <span
              aria-label={`Gateway connection: ${healthStatus}`}
              className={styles.healthPill}
              data-testid="health-pill"
              role="status"
            >
              <span aria-hidden="true" className={`${styles.dot} ${dotClass}`} />
              <span>{healthStatus}</span>
            </span>
            {conn.isStale && (
              <Badge tone="warning">
                <span data-testid="stale-badge">Stale · {conn.staleSeconds}s</span>
              </Badge>
            )}
            {hasCreds && <Badge tone="cache">Auth set</Badge>}
          </div>
        </header>

        <main
          className={styles.content}
          id="main-content"
          style={reducedMotion ? undefined : { viewTransitionName: "main-route" }}
          tabIndex={-1}
        >
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
