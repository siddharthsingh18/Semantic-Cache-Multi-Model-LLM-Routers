import { useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPath, NavigationType, resolvePath, Router, type To } from "react-router-dom";
import { useReducedMotion } from "../lib/useReducedMotion";
import { createCoordinator, TransitionCoordinatorContext } from "../lib/useTransition";

function getWindowLocation(): {
  pathname: string;
  search: string;
  hash: string;
  state: unknown;
  key: string;
} {
  const rawState = window.history.state as { usr?: unknown; key?: string } | null;
  return {
    pathname: window.location.pathname || "/",
    search: window.location.search || "",
    hash: window.location.hash || "",
    state: rawState?.usr ?? null,
    key: rawState?.key ?? "default",
  };
}

/**
 * Drop-in replacement for React Router's BrowserRouter that orchestrates every
 * route push, replace, and browser Back/Forward (`popstate`) through the
 * centralized View Transitions helper.
 */
export function TransitionBrowserRouter({ children }: { children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;

  const [state, setState] = useState(() => ({
    action: NavigationType.Pop,
    location: getWindowLocation(),
  }));
  const stateRef = useRef(state);
  stateRef.current = state;

  const engine = useMemo(() => createCoordinator(() => reducedMotionRef.current, true), []);

  const navigator = useMemo(
    () => ({
      createHref(to: To) {
        return typeof to === "string" ? to : createPath(to);
      },
      encodeLocation(to: To) {
        return resolvePath(to, stateRef.current.location.pathname);
      },
      go(delta: number) {
        window.history.go(delta);
      },
      push(to: To, usrState?: unknown) {
        const prevLoc = stateRef.current.location;
        const resolved = resolvePath(to, prevLoc.pathname);
        const href = createPath(resolved);
        const key = Math.random().toString(36).slice(2, 10);
        const prevIdx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
        window.history.pushState({ usr: usrState ?? null, key, idx: prevIdx + 1 }, "", href);
        const nextLoc = {
          pathname: resolved.pathname,
          search: resolved.search,
          hash: resolved.hash,
          state: usrState ?? null,
          key,
        };
        engine.transitionLocation(prevLoc, nextLoc, NavigationType.Push, () => {
          setState({ action: NavigationType.Push, location: nextLoc });
        });
      },
      replace(to: To, usrState?: unknown) {
        const prevLoc = stateRef.current.location;
        const resolved = resolvePath(to, prevLoc.pathname);
        const href = createPath(resolved);
        const key = Math.random().toString(36).slice(2, 10);
        const prevIdx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
        window.history.replaceState({ usr: usrState ?? null, key, idx: prevIdx }, "", href);
        const nextLoc = {
          pathname: resolved.pathname,
          search: resolved.search,
          hash: resolved.hash,
          state: usrState ?? null,
          key,
        };
        engine.transitionLocation(prevLoc, nextLoc, NavigationType.Replace, () => {
          setState({ action: NavigationType.Replace, location: nextLoc });
        });
      },
    }),
    [engine],
  );

  useLayoutEffect(() => {
    const onPopState = () => {
      const prevLoc = stateRef.current.location;
      const nextLoc = getWindowLocation();
      engine.transitionLocation(prevLoc, nextLoc, NavigationType.Pop, () => {
        setState({ action: NavigationType.Pop, location: nextLoc });
      });
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
    };
  }, [engine]);

  return (
    <TransitionCoordinatorContext.Provider value={engine.coordinator}>
      <Router
        future={{ v7_relativeSplatPath: true }}
        location={state.location}
        navigationType={state.action}
        navigator={navigator}
      >
        {children}
      </Router>
    </TransitionCoordinatorContext.Provider>
  );
}

/**
 * Provides a shared TransitionCoordinator inside tests (`MemoryRouter`) where
 * `TransitionBrowserRouter` is not mounted. No-op pass-through when already
 * nested inside `TransitionBrowserRouter`.
 */
export function TransitionProvider({ children }: { children: ReactNode }) {
  const existing = useContext(TransitionCoordinatorContext);
  const reducedMotion = useReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;

  const engine = useMemo(() => createCoordinator(() => reducedMotionRef.current), []);

  if (existing) {
    return <>{children}</>;
  }

  return (
    <TransitionCoordinatorContext.Provider value={engine.coordinator}>
      {children}
    </TransitionCoordinatorContext.Provider>
  );
}
