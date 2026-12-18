import { lazy, Suspense, type MouseEvent, type TouchEvent, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Badge } from "../components/Badge";
import { BrandLockup } from "../components/BrandLockup";
import { BrandMark } from "../components/BrandMark";
import type { PaletteCommand } from "../components/CommandPalette";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { PrismIcon, type PrismIconName } from "../components/PrismIcon";
import { clearAuthCredentials, useAuthCredentials } from "../lib/authStore";
import { useConnectionStatus } from "../lib/connectionStore";
import { toggleDensityMode, toggleRailCollapsed, useDensityMode, useRailCollapsed } from "../lib/densityStore";
import { getTimeGreeting } from "../lib/format";
import { getRouteTitle, syncDocumentTabStatus } from "../lib/favicon";
import { triggerHaptic } from "../lib/haptics";
import { setMoodPreferences, useActiveMoodTheme } from "../lib/moodStore";
import { setMotionOverride } from "../lib/motionStore";
import { useHealth } from "../lib/queries";
import { useGlidingIndicator } from "../lib/useGlidingIndicator";
import { useStartupSequence } from "../lib/startupSequence";
import { useTransition } from "../lib/useTransition";
import { getNavigationDirection, inferRouteDirection } from "../lib/viewTransitions";
import styles from "./AppShell.module.css";

const CommandPalette = lazy(() =>
  import("../components/CommandPalette").then((m) => ({ default: m.CommandPalette })),
);
const ShortcutsModal = lazy(() =>
  import("../components/ShortcutsModal").then((m) => ({ default: m.ShortcutsModal })),
);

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
  const { startTransition, reducedMotion, isViewTransitionSupported } = useTransition();
  const mainRef = useRef<HTMLElement | null>(null);
  const navListRef = useRef<HTMLElement | null>(null);
  const navItemRefs = useRef<Array<HTMLAnchorElement | null>>([]);
  const hasCreds = Boolean(creds.apiKey.trim() || creds.adminToken.trim());
  const densityMode = useDensityMode();
  const railCollapsed = useRailCollapsed();
  const activeMood = useActiveMoodTheme();
  const startup = useStartupSequence();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const modalRestoreElRef = useRef<HTMLElement | null>(null);
  const gChordTimerRef = useRef<number | null>(null);
  const gChordArmedRef = useRef(false);

  const openPalette = (trigger?: HTMLElement | null) => {
    modalRestoreElRef.current = trigger ?? (document.activeElement as HTMLElement | null);
    setShortcutsOpen(false);
    setPaletteOpen(true);
  };

  const openShortcuts = (trigger?: HTMLElement | null) => {
    modalRestoreElRef.current = trigger ?? (document.activeElement as HTMLElement | null);
    setPaletteOpen(false);
    setShortcutsOpen(true);
  };

  useEffect(() => {
    const goTo = (path: string) => {
      inferRouteDirection(window.location.pathname, path);
      startTransition(() => {
        navigate(path);
      });
    };

    const disarmChord = () => {
      gChordArmedRef.current = false;
      if (gChordTimerRef.current !== null) {
        window.clearTimeout(gChordTimerRef.current);
        gChordTimerRef.current = null;
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (paletteOpen) {
          setPaletteOpen(false);
        } else {
          openPalette();
        }
        return;
      }

      const target = event.target as HTMLElement | null;
      const inEditable =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (inEditable || event.metaKey || event.ctrlKey || event.altKey) {
        disarmChord();
        return;
      }

      if (event.key === "?" && !paletteOpen) {
        event.preventDefault();
        disarmChord();
        setShortcutsOpen((prev) => {
          if (!prev) {
            modalRestoreElRef.current = document.activeElement as HTMLElement | null;
          }
          return !prev;
        });
        return;
      }

      if (paletteOpen || shortcutsOpen) {
        disarmChord();
        return;
      }

      if (event.key === "[") {
        event.preventDefault();
        disarmChord();
        toggleRailCollapsed();
        return;
      }

      const lower = event.key.toLowerCase();
      if (gChordArmedRef.current) {
        disarmChord();
        if (lower === "o") {
          event.preventDefault();
          goTo("/");
        } else if (lower === "a") {
          event.preventDefault();
          goTo("/ask");
        } else if (lower === "l") {
          event.preventDefault();
          goTo("/log");
        } else if (lower === "s") {
          event.preventDefault();
          goTo("/settings");
        }
        return;
      }

      if (lower === "g") {
        gChordArmedRef.current = true;
        gChordTimerRef.current = window.setTimeout(() => {
          gChordArmedRef.current = false;
          gChordTimerRef.current = null;
        }, 800);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      disarmChord();
    };
  }, [navigate, paletteOpen, shortcutsOpen, startTransition]);

  const paletteCommands: PaletteCommand[] = useMemo(
    () => [
      {
        id: "nav-overview",
        group: "Navigate",
        title: "Overview",
        description: "Hero savings, prism lens, KPIs, and insights",
        keywords: "home dashboard stats",
        shortcut: "G O",
        icon: "overview",
        run: () => {
          startTransition(() => {
            navigate("/");
          });
        },
      },
      {
        id: "nav-ask",
        group: "Navigate",
        title: "Ask",
        description: "Send a prompt and trace cache, guard, and router",
        keywords: "prompt test playground",
        shortcut: "G A",
        icon: "ask",
        run: () => {
          startTransition(() => {
            navigate("/ask");
          });
        },
      },
      {
        id: "nav-log",
        group: "Navigate",
        title: "Request Log",
        description: "Inspect individual cached and routed requests",
        keywords: "table history trace",
        shortcut: "G L",
        icon: "log",
        run: () => {
          startTransition(() => {
            navigate("/log");
          });
        },
      },
      {
        id: "nav-settings",
        group: "Navigate",
        title: "Gateway Settings",
        description: "Session credentials, mood, density, and admin actions",
        keywords: "auth token api key theme",
        shortcut: "G S",
        icon: "settings",
        run: () => {
          startTransition(() => {
            navigate("/settings");
          });
        },
      },
      {
        id: "log-hits",
        group: "Filter Log",
        title: "Log: Cache hits",
        description: "Show requests resolved from semantic cache",
        keywords: "filter semantic hit",
        icon: "cache",
        run: () => {
          startTransition(() => {
            navigate("/log?filter=hits");
          });
        },
      },
      {
        id: "log-blocked",
        group: "Filter Log",
        title: "Log: Near-misses blocked",
        description: "Show requests stopped by Slot Guard",
        keywords: "filter guard near-miss",
        icon: "guard",
        run: () => {
          startTransition(() => {
            navigate("/log?filter=blocked");
          });
        },
      },
      {
        id: "log-errors",
        group: "Filter Log",
        title: "Log: Errors & anomalies",
        description: "Show wrong cache hits and handler failures",
        keywords: "filter error anomaly wrong",
        icon: "error",
        run: () => {
          startTransition(() => {
            navigate("/log?filter=errors");
          });
        },
      },
      {
        id: "theme-auto",
        group: "Theme & Mode",
        title: "Appearance: Live mood (Auto)",
        description: "Adapt palette dynamically to gateway performance",
        keywords: "theme dark light auto",
        icon: "router",
        run: () => {
          setMoodPreferences({ appearance: "auto-mood", mood: "auto" });
        },
      },
      {
        id: "theme-calm",
        group: "Theme & Mode",
        title: "Theme: Calm (Dark purple)",
        keywords: "mood violet dark",
        icon: "overview",
        run: () => {
          setMoodPreferences({ appearance: "dark", mood: "calm" });
        },
      },
      {
        id: "theme-dawn",
        group: "Theme & Mode",
        title: "Theme: Dawn (Light mode)",
        keywords: "mood light peach lavender",
        icon: "ask",
        run: () => {
          setMoodPreferences({ appearance: "light", mood: "dawn" });
        },
      },
      {
        id: "theme-hit-streak",
        group: "Theme & Mode",
        title: "Theme: Hit streak (Teal)",
        keywords: "mood teal cache",
        icon: "cache",
        run: () => {
          setMoodPreferences({ appearance: "dark", mood: "hit-streak" });
        },
      },
      {
        id: "motion-full",
        group: "Theme & Mode",
        title: "Motion: Full",
        keywords: "animation motion webgl",
        icon: "tiers",
        run: () => {
          setMotionOverride("full");
        },
      },
      {
        id: "motion-reduced",
        group: "Theme & Mode",
        title: "Motion: Reduced",
        keywords: "animation reduced accessibility",
        icon: "tiers",
        run: () => {
          setMotionOverride("reduced");
        },
      },
      {
        id: "ws-density",
        group: "Workspace",
        title:
          densityMode === "compact"
            ? "Switch to Comfortable density"
            : "Switch to Compact density",
        description: "Scales global spacing tokens while keeping 44 px touch targets",
        keywords: "compact comfortable spacing layout",
        icon: "filter",
        run: () => {
          toggleDensityMode();
        },
      },
      {
        id: "ws-rail",
        group: "Workspace",
        title: railCollapsed ? "Expand navigation rail" : "Collapse rail to icons",
        description: "Switch desktop navigation between wide labels and compact icons",
        keywords: "sidebar collapse icons ultra-wide",
        shortcut: "[",
        icon: "back",
        run: () => {
          toggleRailCollapsed();
        },
      },
      {
        id: "act-refresh",
        group: "Actions",
        title: "Refresh gateway telemetry",
        description: "Re-fetch stats, log, health, and config now",
        keywords: "reload stats poll",
        icon: "router",
        run: () => {
          void qc.invalidateQueries();
        },
      },
      {
        id: "act-shortcuts",
        group: "Actions",
        title: "Open keyboard shortcuts",
        keywords: "help keys",
        shortcut: "?",
        icon: "info",
        run: () => {
          setShortcutsOpen(true);
        },
      },
      ...(hasCreds
        ? [
            {
              id: "act-clear-creds",
              group: "Actions" as const,
              title: "Clear session credentials",
              keywords: "logout api key admin token",
              icon: "close" as const,
              run: () => {
                clearAuthCredentials();
              },
            },
          ]
        : []),
    ],
    [densityMode, hasCreds, navigate, qc, railCollapsed, startTransition],
  );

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
        inferRouteDirection(location.pathname, target.to);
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
    railCollapsed,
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
    inferRouteDirection(location.pathname, to);
    startTransition(() => {
      navigate(to);
    });
  };

  useEffect(() => {
    if (reducedMotion || isViewTransitionSupported) return;
    const el = mainRef.current;
    if (!el || typeof el.animate !== "function") return;
    const dir = getNavigationDirection();
    const y0 = dir === "back" ? -12 : 12;
    const anim = el.animate(
      [
        { opacity: 0.72, transform: `translate3d(0, ${String(y0)}px, 0)` },
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
      ],
      { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" },
    );
    return () => {
      anim.cancel();
    };
  }, [location.pathname, reducedMotion, isViewTransitionSupported]);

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

  const tabState =
    healthStatus === "offline"
      ? "offline"
      : activeMood === "alert"
        ? "alert"
        : "live";

  useEffect(() => {
    syncDocumentTabStatus({ pathname: location.pathname, state: tabState });
  }, [location.pathname, tabState]);

  const isOverview = location.pathname === "/";
  const routeContextLabel = isOverview
    ? getTimeGreeting()
    : `Oriel / ${getRouteTitle(location.pathname)}`;

  return (
    <div className={styles.layout}>
      <a className={styles.skipLink} href="#main-content">
        Skip to main content
      </a>

      <aside aria-label="Primary navigation" className={styles.rail}>
        <div className={styles.brandBlock}>
          {railCollapsed ? (
            <div className={styles.brandCollapsed}>
              <BrandMark animate={startup.phase === "logo"} label="Oriel" size={26} />
            </div>
          ) : (
            <BrandLockup animate={startup.phase === "logo"} size="sm" tagline="Cache · Guard · Router" />
          )}
        </div>

        <nav aria-label="Gateway routes" className={styles.navList} ref={navListRef}>
          <span
            aria-hidden="true"
            className={styles.navIndicator}
            data-active-index={String(activeNavIndex)}
            data-stretching={navIndicator.stretching}
            data-testid="nav-gliding-indicator"
            style={
              reducedMotion
                ? navIndicator.style
                : { ...navIndicator.style, viewTransitionName: "nav-active-pill" }
            }
          />
          {NAV_ITEMS.map((item, idx) => (
            <NavLink
              aria-label={item.label}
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
              title={item.label}
              to={item.to}
            >
              {({ isActive }) => (
                <>
                  <span aria-hidden="true" className={styles.navIcon}>
                    <PrismIcon interactive name={item.icon} selected={isActive} size={16} />
                  </span>
                  <span className={styles.navLabel}>{item.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className={styles.railFooter}>
          {import.meta.env.DEV && !railCollapsed && (
            <div className={styles.designFooter}>
              <Link className={styles.designLink} to="/design">
                Design tokens →
              </Link>
            </div>
          )}
          <button
            aria-expanded={!railCollapsed}
            aria-label={railCollapsed ? "Expand rail" : "Collapse rail"}
            className={styles.railToggle}
            data-testid="rail-collapse-btn"
            onClick={() => {
              toggleRailCollapsed();
            }}
            title={railCollapsed ? "Expand rail ([)" : "Collapse rail ([)"}
            type="button"
          >
            <PrismIcon
              className={railCollapsed ? styles.railToggleFlipped : undefined}
              name="back"
              size={16}
            />
            <span className={styles.navLabel}>
              {railCollapsed ? "Expand rail" : "Collapse rail"}
            </span>
          </button>
        </div>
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
              <BrandMark animate={startup.phase === "logo"} size={16} />
              <span>Oriel · LLM Gateway</span>
            </span>
            <p className={isOverview ? styles.greeting : styles.breadcrumb}>{routeContextLabel}</p>
          </div>

          <div className={styles.statusRow}>
            <button
              className={styles.cmdBtn}
              data-testid="command-palette-trigger"
              onClick={(e) => {
                openPalette(e.currentTarget);
              }}
              title="Command palette (Cmd or Ctrl + K)"
              type="button"
            >
              <PrismIcon name="search" size={14} />
              <span className={styles.cmdLabel}>Command palette</span>
              <span aria-hidden="true" className={styles.cmdKbd}>
                ⌘K
              </span>
            </button>
            <button
              aria-label="Keyboard shortcuts (?)"
              className={styles.helpBtn}
              data-testid="shortcuts-trigger"
              onClick={(e) => {
                openShortcuts(e.currentTarget);
              }}
              type="button"
            >
              <span aria-hidden="true" className={styles.helpGlyph}>
                ?
              </span>
            </button>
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
          ref={mainRef}
          style={reducedMotion ? undefined : { viewTransitionName: "main-route" }}
          tabIndex={-1}
        >
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>

      {paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            commands={paletteCommands}
            onClose={() => {
              setPaletteOpen(false);
            }}
            open={paletteOpen}
            restoreFocusEl={modalRestoreElRef.current}
          />
        </Suspense>
      )}

      {shortcutsOpen && (
        <Suspense fallback={null}>
          <ShortcutsModal
            onClose={() => {
              setShortcutsOpen(false);
            }}
            open={shortcutsOpen}
            restoreFocusEl={modalRestoreElRef.current}
          />
        </Suspense>
      )}
    </div>
  );
}
