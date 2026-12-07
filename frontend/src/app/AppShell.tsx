import { useRef } from "react";
import { Link, NavLink, Outlet, matchPath, useLocation } from "react-router-dom";
import { Badge, BrandLockup, ErrorBoundary } from "../components";
import { useAuthCredentials } from "../lib/authStore";
import { useHealth } from "../lib/queries";
import { useConnectionStatus } from "../lib/useConnectionStatus";
import { useGlidingIndicator } from "../lib/useGlidingIndicator";
import { useHeaderScrollEffect } from "../lib/useScrollEffects";
import { useTransition } from "../lib/useTransition";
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
  useHealth();
  const connection = useConnectionStatus();
  const creds = useAuthCredentials();
  const location = useLocation();
  const hasCreds = Boolean(creds.apiKey || creds.adminToken);

  const activeNavIndex = NAV_ITEMS.findIndex((item) =>
    Boolean(matchPath({ path: item.to, end: Boolean(item.end) }, location.pathname)),
  );
  const activeRouteLabel = NAV_ITEMS[activeNavIndex]?.label ?? "Overview";
  const routeKicker = `Gateway Console · ${activeRouteLabel}`;
  const { containerRef, indicatorRef, setItemRef, hasIndicator, indicatorStyle } =
    useGlidingIndicator(activeNavIndex);
  const { isSupported: vtSupported, reducedMotion } = useTransition();
  const headerRef = useRef<HTMLElement | null>(null);
  const { scrolled } = useHeaderScrollEffect(headerRef);
  const vtEnabled = vtSupported && !reducedMotion;

  const dotClass =
    connection.status === "live"
      ? styles.dotOk
      : connection.status === "reconnecting"
        ? styles.dotChecking
        : styles.dotError;

  return (
    <div className={styles.layout}>
      <a className={styles.skipLink} href="#main-content">
        Skip to main content
      </a>
      <aside aria-label="Primary navigation" className={styles.rail}>
        <div className={styles.brandBlock}>
          <BrandLockup animated size="sm" subtitle="Cache · Guard · Router" />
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
            data-vt-indicator="true"
            ref={indicatorRef}
            style={
              vtEnabled
                ? { ...indicatorStyle, viewTransitionName: "nav-pill-indicator" }
                : indicatorStyle
            }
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
        <header
          className={styles.topBar}
          data-scrolled={scrolled ? "true" : "false"}
          ref={headerRef}
        >
          <span className={styles.routeKicker}>{routeKicker}</span>
          <div className={styles.statusCluster}>
            <span
              aria-label={`Connection status: ${connection.status}`}
              className={styles.healthPill}
              data-connection-status={connection.status}
              data-testid="connection-badge"
              role="status"
            >
              <span aria-hidden="true" className={`${styles.statusDot} ${dotClass}`} />
              <span>{connection.status}</span>
            </span>
            {connection.isStale && (
              <Badge data-testid="global-stale-badge" tone="warning">
                Stale data
              </Badge>
            )}
            {hasCreds && <Badge tone="cache">Token set</Badge>}
          </div>
        </header>

        <main
          className={styles.content}
          id="main-content"
          style={vtEnabled ? { viewTransitionName: "route-content" } : undefined}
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
