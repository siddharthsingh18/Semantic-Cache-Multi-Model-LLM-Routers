import { useQueryClient } from "@tanstack/react-query";
import {
  type MouseEvent,
  type PointerEvent,
  type TouchEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Link, NavLink, Outlet, matchPath, useLocation } from "react-router-dom";
import { Badge, BrandLockup, ErrorBoundary } from "../components";
import { applyRubberBand } from "../components/bottomSheetPhysics";
import { useAuthCredentials } from "../lib/authStore";
import { setAnimationActive, setPageBusySource } from "../lib/frameBudget";
import { triggerHaptic } from "../lib/haptics";
import { queryKeys, useHealth } from "../lib/queries";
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

function interpolatePiecewise(value: number, input: number[], output: number[]): number {
  if (value <= input[0]) return output[0];
  const last = input.length - 1;
  if (value >= input[last]) return output[last];
  for (let i = 0; i < last; i += 1) {
    if (value <= input[i + 1]) {
      const span = input[i + 1] - input[i];
      const t = span === 0 ? 0 : (value - input[i]) / span;
      return output[i] + (output[i + 1] - output[i]) * t;
    }
  }
  return output[last];
}
const PULL_THRESHOLD_PX = 64;
const SWIPE_THRESHOLD_PX = 60;

function isInteractiveGestureTarget(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null;
  if (!el) return false;
  if (el.closest("input, textarea, select, [role='slider'], [data-testid='toast']")) {
    return true;
  }
  // Allow horizontal scrolling inside tables without switching tabs
  const scrollWrap = el.closest("[class*='tableWrap']");
  if (scrollWrap && scrollWrap.scrollWidth > scrollWrap.clientWidth) {
    return true;
  }
  return false;
}

export function AppShell() {
  useHealth();
  const qc = useQueryClient();
  const connection = useConnectionStatus();
  const creds = useAuthCredentials();
  const location = useLocation();
  const hasCreds = Boolean(creds.apiKey || creds.adminToken);

  const activeNavIndex = NAV_ITEMS.findIndex((item) =>
    Boolean(matchPath({ path: item.to, end: Boolean(item.end) }, location.pathname)),
  );

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
  }, [location.pathname]);
  const activeRouteLabel = NAV_ITEMS[activeNavIndex]?.label ?? "Overview";
  const routeKicker = `Gateway Console · ${activeRouteLabel}`;
  const { containerRef, indicatorRef, setItemRef, hasIndicator, indicatorStyle } =
    useGlidingIndicator(activeNavIndex);
  const { isSupported: vtSupported, navigate, reducedMotion } = useTransition();
  const headerRef = useRef<HTMLElement | null>(null);
  const { scrolled } = useHeaderScrollEffect(headerRef);
  const vtEnabled = vtSupported && !reducedMotion;

  // Motion physics for pull-to-refresh stretching orb & horizontal tab swipe (lazy-loaded on drag)
  const pullYValRef = useRef(0);
  const swipeXValRef = useRef(0);
  const pullAnimCancelRef = useRef<(() => void) | null>(null);
  const swipeAnimCancelRef = useRef<(() => void) | null>(null);

  const pullIndicatorRef = useRef<HTMLDivElement | null>(null);
  const pullOrbRef = useRef<HTMLSpanElement | null>(null);
  const swipeStageRef = useRef<HTMLElement | null>(null);

  const setPullY = useCallback((nextPull: number) => {
    pullYValRef.current = nextPull;
    const h = interpolatePiecewise(nextPull, [0, 110], [0, 72]);
    const opacity = interpolatePiecewise(nextPull, [0, 14, PULL_THRESHOLD_PX], [0, 0.72, 1]);
    const scaleY = interpolatePiecewise(nextPull, [0, PULL_THRESHOLD_PX, 115], [0.45, 1.38, 1.56]);
    const scaleX = interpolatePiecewise(nextPull, [0, PULL_THRESHOLD_PX, 115], [0.45, 0.82, 0.74]);
    if (pullIndicatorRef.current) {
      pullIndicatorRef.current.style.height = `${String(h)}px`;
      pullIndicatorRef.current.style.opacity = String(opacity);
    }
    if (pullOrbRef.current) {
      pullOrbRef.current.style.transform = `scale(${String(scaleX)}, ${String(scaleY)})`;
    }
  }, []);

  const setSwipeX = useCallback((nextX: number) => {
    swipeXValRef.current = nextX;
    if (swipeStageRef.current) {
      swipeStageRef.current.style.transform =
        Math.abs(nextX) > 0.25 ? `translate3d(${String(nextX)}px, 0, 0)` : "";
    }
  }, []);

  const animateGestureSpring = useCallback(
    (
      cancelRef: { current: (() => void) | null },
      from: number,
      to: number,
      spring: { stiffness: number; damping: number },
      apply: (v: number) => void,
      onComplete?: () => void,
    ) => {
      cancelRef.current?.();
      let cancelled = false;
      let controls: { stop: () => void } | null = null;
      cancelRef.current = () => {
        cancelled = true;
        controls?.stop();
      };
      void import("motion/react")
        .then(({ animate }) => {
          if (cancelled) return;
          controls = animate(from, to, {
            type: "spring",
            stiffness: spring.stiffness,
            damping: spring.damping,
            onUpdate: apply,
            onComplete: () => {
              if (!cancelled) onComplete?.();
            },
          });
        })
        .catch(() => {
          if (!cancelled) {
            apply(to);
            onComplete?.();
          }
        });
    },
    [],
  );

  useEffect(() => {
    setPullY(0);
    setSwipeX(0);
    return () => {
      pullAnimCancelRef.current?.();
      swipeAnimCancelRef.current?.();
    };
  }, [setPullY, setSwipeX]);

  const [pullState, setPullState] = useState<"idle" | "pulling" | "ready" | "refreshing">("idle");

  const lastGestureCommitTsRef = useRef<number>(0);

  const gestureRef = useRef<{
    active: boolean;
    source: "pointer" | "touch" | null;
    axis: "none" | "x" | "y";
    startX: number;
    startY: number;
    lastX: number;
    lastTs: number;
    vx: number;
    startedAtTop: boolean;
  }>({
    active: false,
    source: null,
    axis: "none",
    startX: 0,
    startY: 0,
    lastX: 0,
    lastTs: 0,
    vx: 0,
    startedAtTop: false,
  });

  const beginGesture = (
    clientX: number,
    clientY: number,
    target: EventTarget | null,
    source: "pointer" | "touch",
  ) => {
    if (gestureRef.current.active && gestureRef.current.source !== source) return;
    if (isInteractiveGestureTarget(target)) return;
    if (
      typeof document !== "undefined" &&
      document.querySelector('[role="dialog"], [role="alertdialog"]')
    ) {
      return;
    }
    const scrollTop =
      typeof window !== "undefined" ? window.scrollY || document.documentElement.scrollTop : 0;
    gestureRef.current = {
      active: true,
      source,
      axis: "none",
      startX: clientX,
      startY: clientY,
      lastX: clientX,
      lastTs: performance.now(),
      vx: 0,
      startedAtTop: scrollTop <= 2,
    };
  };

  const moveGesture = (clientX: number, clientY: number) => {
    const g = gestureRef.current;
    if (!g.active) return;

    const dx = clientX - g.startX;
    const dy = clientY - g.startY;
    const now = performance.now();
    const dt = Math.max(0.004, (now - g.lastTs) / 1000);
    g.vx = g.vx * 0.45 + ((clientX - g.lastX) / dt) * 0.55;
    g.lastX = clientX;
    g.lastTs = now;

    if (g.axis === "none") {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.35) {
        g.axis = "x";
        lastGestureCommitTsRef.current = performance.now();
        setPageBusySource("tab-swipe", true);
        setAnimationActive("tab-swipe-pull", true);
        if (swipeStageRef.current) {
          swipeStageRef.current.style.willChange = "transform";
        }
      } else if (
        pullState !== "refreshing" &&
        dy > 10 &&
        g.startedAtTop &&
        dy > Math.abs(dx) * 1.25
      ) {
        g.axis = "y";
        lastGestureCommitTsRef.current = performance.now();
        setPageBusySource("pull-refresh", true);
        setAnimationActive("tab-swipe-pull", true);
      } else {
        // Normal vertical scrolling: disengage immediately so we never fight scrolling
        g.active = false;
        g.source = null;
        return;
      }
    }

    if (g.axis === "x") {
      const atLeftEdge = activeNavIndex <= 0 && dx > 0;
      const atRightEdge = activeNavIndex >= NAV_ITEMS.length - 1 && dx < 0;
      const clamped =
        atLeftEdge || atRightEdge ? applyRubberBand(dx, 220, 0.32) : applyRubberBand(dx, 320, 0.52);
      setSwipeX(reducedMotion ? 0 : clamped);
      return;
    }

    if (dy <= 0) {
      setPullY(0);
      setPullState("idle");
      return;
    }
    const nextPull = Math.min(115, applyRubberBand(dy * 0.78, 180, 0.72));
    setPullY(nextPull);
    setPullState(nextPull >= PULL_THRESHOLD_PX ? "ready" : "pulling");
  };

  const finishGesture = () => {
    const g = gestureRef.current;
    if (!g.active) return;
    const finalAxis = g.axis;
    const finalDx = g.lastX - g.startX;
    const finalVx = g.vx;
    g.active = false;
    g.source = null;
    g.axis = "none";

    if (finalAxis === "x") {
      lastGestureCommitTsRef.current = performance.now();
      if (reducedMotion) {
        setSwipeX(0);
        if (swipeStageRef.current) {
          swipeStageRef.current.style.willChange = "auto";
        }
        setPageBusySource("tab-swipe", false);
        setAnimationActive("tab-swipe-pull", false);
      } else {
        animateGestureSpring(
          swipeAnimCancelRef,
          swipeXValRef.current,
          0,
          { stiffness: 420, damping: 36 },
          setSwipeX,
          () => {
            if (swipeStageRef.current) {
              swipeStageRef.current.style.willChange = "auto";
            }
            setPageBusySource("tab-swipe", false);
            setAnimationActive("tab-swipe-pull", false);
          },
        );
      }

      const qualifies =
        Math.abs(finalDx) >= SWIPE_THRESHOLD_PX ||
        (Math.abs(finalDx) >= 32 && Math.abs(finalVx) >= 420);

      if (qualifies && activeNavIndex >= 0) {
        const nextIndex = finalDx < 0 ? activeNavIndex + 1 : activeNavIndex - 1;
        if (nextIndex >= 0 && nextIndex < NAV_ITEMS.length) {
          triggerHaptic(10);
          navigate(NAV_ITEMS[nextIndex].to, { kind: "route" });
        }
      }
      return;
    }

    if (finalAxis === "y") {
      const currentPull = pullYValRef.current;
      if (currentPull >= PULL_THRESHOLD_PX) {
        setPullState("refreshing");
        triggerHaptic(10);
        if (reducedMotion) {
          setPullY(52);
        } else {
          animateGestureSpring(
            pullAnimCancelRef,
            pullYValRef.current,
            52,
            { stiffness: 360, damping: 32 },
            setPullY,
          );
        }

        void Promise.allSettled([
          qc.refetchQueries({ queryKey: queryKeys.stats }),
          qc.refetchQueries({ queryKey: queryKeys.health }),
        ]).finally(() => {
          setPullState("idle");
          setPageBusySource("pull-refresh", false);
          setAnimationActive("tab-swipe-pull", false);
          if (reducedMotion) {
            setPullY(0);
          } else {
            animateGestureSpring(
              pullAnimCancelRef,
              pullYValRef.current,
              0,
              { stiffness: 380, damping: 34 },
              setPullY,
            );
          }
        });
      } else {
        setPullState("idle");
        setPageBusySource("pull-refresh", false);
        setAnimationActive("tab-swipe-pull", false);
        if (reducedMotion) {
          setPullY(0);
        } else {
          animateGestureSpring(
            pullAnimCancelRef,
            pullYValRef.current,
            0,
            { stiffness: 420, damping: 34 },
            setPullY,
          );
        }
      }
    }
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") return;
    beginGesture(event.clientX, event.clientY, event.target, "pointer");
  };
  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") return;
    moveGesture(event.clientX, event.clientY);
  };
  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches.item(0);
    if (touch) {
      beginGesture(touch.clientX, touch.clientY, event.target, "touch");
    }
  };
  const handleTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches.item(0);
    if (touch) {
      moveGesture(touch.clientX, touch.clientY);
    }
  };
  const handleWorkspaceClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    // Suppress accidental synthesized click right after a committed swipe/pull gesture
    const elapsed = performance.now() - lastGestureCommitTsRef.current;
    if (lastGestureCommitTsRef.current > 0 && elapsed < 80) {
      lastGestureCommitTsRef.current = 0;
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const dotClass =
    connection.status === "live"
      ? styles.dotOk
      : connection.status === "reconnecting"
        ? styles.dotChecking
        : styles.dotError;

  const pullStatusText =
    pullState === "refreshing"
      ? "Refreshing stats…"
      : pullState === "ready"
        ? "Release to refresh"
        : pullState === "pulling"
          ? "Pull to refresh"
          : "";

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

      <div
        className={styles.workspace}
        onClickCapture={handleWorkspaceClickCapture}
        onPointerCancel={finishGesture}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishGesture}
        onTouchCancel={finishGesture}
        onTouchEnd={finishGesture}
        onTouchMove={handleTouchMove}
        onTouchStart={handleTouchStart}
      >
        <div
          aria-live="polite"
          className={styles.pullIndicator}
          data-state={pullState}
          data-testid="pull-refresh-indicator"
          ref={pullIndicatorRef}
          role="status"
          style={{ height: 0, opacity: 0 }}
        >
          <span
            aria-hidden="true"
            className={
              pullState === "refreshing"
                ? `${styles.pullOrb} ${styles.pullOrbRefreshing}`
                : styles.pullOrb
            }
            data-testid="pull-refresh-orb"
            ref={pullOrbRef}
          />
          {pullStatusText && <span className={styles.pullLabel}>{pullStatusText}</span>}
        </div>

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
          className={`${styles.content} ${styles.swipeStage}`}
          id="main-content"
          ref={swipeStageRef}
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
