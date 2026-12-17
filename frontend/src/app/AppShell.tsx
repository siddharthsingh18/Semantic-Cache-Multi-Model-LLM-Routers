import { type MouseEvent, type TouchEvent, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Badge } from "../components/Badge";
import { BrandLockup } from "../components/BrandLockup";
import { BrandMark } from "../components/BrandMark";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { PrismIcon, type PrismIconName } from "../components/PrismIcon";
import { useAuthCredentials } from "../lib/authStore";
import { useConnectionStatus } from "../lib/connectionStore";
import { getTimeGreeting } from "../lib/format";
import { triggerHaptic } from "../lib/haptics";
import { useHealth } from "../lib/queries";
import { useStartupSequence } from "../lib/startupSequence";
import { useGlidingIndicator } from "../lib/useGlidingIndicator";
import { useTransition } from "../lib/useTransition";
import styles from "./AppShell.module.css";

interface NavSpec {
  to: string;
  label: string;
  icon: PrismIconName;
  end?: boolean;
}

const NAV_ITEMS: NavSpec[] = [
  { to: "/", label: "Overview", icon: "overview", end: true },
  { to: "/ask", label: "Ask", icon: "ask" },
  { to: "/log", label: "Log", icon: "log" },
  { to: "/settings", label: "Settings", icon: "settings" },
];

export function AppShell() {
  const qc = useQueryClient();
  const health = useHealth();
  const conn = useConnectionStatus();
  const creds = useAuthCredentials();
  const location = useLocation();
  const navigate = useNavigate();
  const { startTransition, reducedMotion } = useTransition();
  const startup = useStartupSequence();
  const navListRef = useRef<HTMLElement | null>(null);
  const navItemRefs = useRef<Array<HTMLAnchorElement | null>>([]);
  const hasCreds = Boolean(creds.apiKey.trim() || creds.adminToken.trim());

  const [pullPx, setPullPx] = useState(0);
  const [refreshingPull, setRefreshingPull] = useState(false);
  const touchGestureRef = useRef<{
    startX: number;
    startY: number;
    startTs: number;
    startScrollY: number;
    lockedMode: "none" | "pull" | "swipe" | "ignore";
  } | null>(null);

  const isTouchEligibleTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof Element)) return false;
    if (
      target.closest(
        'input, textarea, select, [role="slider"], [role="dialog"], [data-no-tab-swipe]',
      )
    ) {
      return false;
    }
    let cur: Element | null = target;
    while (cur && cur !== document.body) {
      if (cur.scrollWidth > cur.clientWidth + 4) {
        const overflowX = window.getComputedStyle(cur).overflowX;
        if (overflowX === "auto" || overflowX === "scroll") {
          return false;
        }
      }
      cur = cur.parentElement;
    }
    return true;
  };

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (event.touches.length !== 1 || !isTouchEligibleTarget(event.target)) {
      touchGestureRef.current = null;
      return;
    }
    const touch = event.touches[0];
    touchGestureRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      startTs: performance.now(),
      startScrollY: typeof window !== "undefined" ? window.scrollY : 0,
      lockedMode: "none",
    };
  };

  const handleTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const gesture = touchGestureRef.current;
    if (!gesture || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dx = touch.clientX - gesture.startX;
    const dy = touch.clientY - gesture.startY;

    if (gesture.lockedMode === "none") {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.45) {
        gesture.lockedMode = "swipe";
      } else if (dy > 0 && gesture.startScrollY <= 1 && window.scrollY <= 1) {
        gesture.lockedMode = "pull";
      } else {
        gesture.lockedMode = "ignore";
        return;
      }
    }

    if (gesture.lockedMode === "pull") {
      const clamped = Math.max(0, Math.min(96, dy * 0.55));
      setPullPx(clamped);
    }
  };

  const handleTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const gesture = touchGestureRef.current;
    touchGestureRef.current = null;
    if (!gesture) return;

    const touch = event.changedTouches[0];
    const dx = touch ? touch.clientX - gesture.startX : 0;
    const dy = touch ? touch.clientY - gesture.startY : 0;
    const dt = performance.now() - gesture.startTs;

    if (gesture.lockedMode === "pull") {
      if (pullPx >= 64) {
        triggerHaptic(10);
        setRefreshingPull(true);
        void qc.invalidateQueries().finally(() => {
          window.setTimeout(() => {
            setRefreshingPull(false);
          }, 400);
        });
      }
      if (!reducedMotion && pullPx > 0) {
        void import("motion/react").then(({ animate }) => {
          animate(pullPx, 0, {
            type: "spring",
            stiffness: 360,
            damping: 30,
            onUpdate: (v) => {
              setPullPx(v);
            },
          });
        });
      } else {
        setPullPx(0);
      }
      return;
    }

    const sel = typeof window !== "undefined" ? window.getSelection()?.toString() : "";
    if (
      gesture.lockedMode === "swipe" &&
      !sel &&
      dt < 650 &&
      Math.abs(dx) >= 60 &&
      Math.abs(dx) > Math.abs(dy) * 1.8 &&
      activeNavIndex >= 0
    ) {
      const nextIndex = dx < 0 ? activeNavIndex + 1 : activeNavIndex - 1;
      const target = NAV_ITEMS[nextIndex];
      if (target) {
        triggerHaptic(10);
        startTransition(() => {
          navigate(target.to);
        });
      }
    }
  };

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
    <div className={styles.layout} data-startup-phase={startup.phase}>
      {startup.active && (
        <div
          aria-live="polite"
          className={styles.startupBanner}
          data-testid="startup-sequence"
          role="status"
        >
          <div className={styles.startupPill}>
            <BrandMark label="Oriel waking up" size={20} />
            <span>Initializing gateway lens</span>
            <button
              aria-label="Skip startup animation"
              className={styles.startupSkip}
              onClick={startup.skip}
              type="button"
            >
              Skip
            </button>
          </div>
        </div>
      )}
      <a className={styles.skipLink} href="#main-content">
        Skip to main content
      </a>

      <aside aria-label="Primary navigation" className={styles.rail}>
        <div className={styles.brandBlock}>
          <BrandLockup animate={false} size="sm" tagline="Cache · Guard · Router" />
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
                <PrismIcon interactive name={item.icon} size={16} />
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

      <div
        className={styles.workspace}
        data-testid="app-workspace"
        onTouchEnd={handleTouchEnd}
        onTouchMove={handleTouchMove}
        onTouchStart={handleTouchStart}
      >
        {(pullPx > 2 || refreshingPull) && (
          <div
            aria-live="polite"
            className={styles.pullIndicator}
            data-testid="pull-refresh-indicator"
            role="status"
            style={{
              opacity: refreshingPull ? 1 : Math.min(1, pullPx / 52),
              transform: `translate3d(-50%, ${String(Math.round(refreshingPull ? 12 : Math.min(44, pullPx * 0.45)))}px, 0)`,
            }}
          >
            <span
              aria-hidden="true"
              className={styles.pullOrb}
              data-testid="pull-refresh-orb"
              style={
                reducedMotion
                  ? undefined
                  : {
                      transform: `scaleX(${(1 - Math.min(0.18, pullPx / 520)).toFixed(3)}) scaleY(${(1 + Math.min(0.48, pullPx / 180)).toFixed(3)})`,
                    }
              }
            />
            <span>
              {refreshingPull
                ? "Refreshing telemetry…"
                : pullPx >= 64
                  ? "Release to refresh"
                  : "Pull down to refresh"}
            </span>
          </div>
        )}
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
