import { createContext, useCallback, useContext, useMemo, useRef, type CSSProperties } from "react";
import {
  NavigationType,
  resolvePath,
  useLocation,
  useNavigate,
  type NavigateOptions,
  type To,
} from "react-router-dom";
import { useReducedMotion } from "./useReducedMotion";
import { startViewTransitionCycle, supportsViewTransitions } from "./viewTransition";

export interface LocationLike {
  pathname: string;
  search: string;
  hash: string;
}

export interface SharedElementSpec {
  /** Base prefix for `view-transition-name`: `<prefix>-card`, `<prefix>-title`, `<prefix>-glow`. */
  prefix: string;
  card?: HTMLElement | null;
  title?: HTMLElement | null;
  glow?: HTMLElement | null;
}

export interface SharedElementRouteHandler {
  id: string;
  /** Extracts an active detail key from location search/path, or null when closed. */
  getKey: (loc: LocationLike) => string | null;
  /** Resolves the list card/row DOM nodes matching `key` for shared-element morphing. */
  resolveSpec: (key: string) => SharedElementSpec | null;
}

export interface TransitionRunOptions {
  update: () => void;
  kind?: "route" | "route-pop" | "shared";
  source?: SharedElementSpec | null;
  target?: () => SharedElementSpec | null;
  onFinished?: () => void;
}

export interface TransitionNavigateOptions extends NavigateOptions {
  source?: SharedElementSpec | null;
  kind?: "route" | "shared";
}

export interface SharedStylesSet {
  card: CSSProperties;
  title: CSSProperties;
  glow: CSSProperties;
}

export interface TransitionCoordinator {
  managesRouterNavigation: boolean;
  runTransition: (opts: TransitionRunOptions) => boolean;
  setPendingSource: (spec: SharedElementSpec | null) => void;
  setPendingKind: (kind: "route" | "shared" | null) => void;
  registerSharedHandler: (handler: SharedElementRouteHandler) => () => void;
}

export const TransitionCoordinatorContext = createContext<TransitionCoordinator | null>(null);

function isRenderableElement(el: HTMLElement | null | undefined): el is HTMLElement {
  if (!el || !el.isConnected) return false;
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    return window.getComputedStyle(el).display !== "none";
  }
  return true;
}

function applySharedSpec(spec: SharedElementSpec | null | undefined): HTMLElement[] {
  if (!spec) return [];
  const applied: HTMLElement[] = [];
  const pairs: Array<[HTMLElement | null | undefined, string]> = [
    [spec.card, `${spec.prefix}-card`],
    [spec.title, `${spec.prefix}-title`],
    [spec.glow, `${spec.prefix}-glow`],
  ];
  for (const [el, name] of pairs) {
    if (isRenderableElement(el)) {
      el.style.viewTransitionName = name;
      applied.push(el);
    }
  }
  return applied;
}

function clearElements(elements: HTMLElement[]): void {
  for (const el of elements) {
    el.style.viewTransitionName = "";
  }
}

function finishActiveIndicatorAnimations(): void {
  if (typeof document === "undefined") return;
  const indicators = document.querySelectorAll<HTMLElement>('[data-vt-indicator="true"]');
  indicators.forEach((el) => {
    if (typeof el.getAnimations === "function") {
      for (const anim of el.getAnimations()) {
        anim.finish();
      }
    }
  });
}

export function createCoordinator(
  getReducedMotion: () => boolean,
  managesRouterNavigation = false,
) {
  const handlers = new Map<string, SharedElementRouteHandler>();
  let pendingSource: SharedElementSpec | null = null;
  let pendingKind: "route" | "shared" | null = null;

  const setPendingSource = (spec: SharedElementSpec | null) => {
    pendingSource = spec;
  };

  const setPendingKind = (kind: "route" | "shared" | null) => {
    pendingKind = kind;
  };

  const registerSharedHandler = (handler: SharedElementRouteHandler) => {
    handlers.set(handler.id, handler);
    return () => {
      handlers.delete(handler.id);
    };
  };

  const runTransition = ({
    update,
    kind = "shared",
    source,
    target,
    onFinished,
  }: TransitionRunOptions): boolean => {
    const appliedOld: HTMLElement[] = [];
    const appliedNew: HTMLElement[] = [];
    const effectiveSource = source ?? pendingSource;
    pendingSource = null;

    return startViewTransitionCycle({
      reducedMotion: getReducedMotion(),
      kind,
      beforeOldSnapshot: () => {
        appliedOld.push(...applySharedSpec(effectiveSource));
      },
      update: () => {
        clearElements(appliedOld);
        update();
      },
      afterDomCommit: (usedVt) => {
        if (usedVt) {
          finishActiveIndicatorAnimations();
          if (target) {
            appliedNew.push(...applySharedSpec(target()));
          }
        }
      },
      onFinished: () => {
        clearElements(appliedOld);
        clearElements(appliedNew);
        onFinished?.();
      },
    });
  };

  const transitionLocation = (
    prevLoc: LocationLike,
    nextLoc: LocationLike,
    action: NavigationType,
    commitState: () => void,
  ): void => {
    const routeChanged = prevLoc.pathname !== nextLoc.pathname;
    const explicitKind = pendingKind;
    pendingKind = null;
    const explicitSource = pendingSource;
    pendingSource = null;

    // Skip transition when clicking link to exact same URL with no change.
    if (
      !routeChanged &&
      prevLoc.search === nextLoc.search &&
      prevLoc.hash === nextLoc.hash &&
      !explicitSource
    ) {
      commitState();
      return;
    }

    let sourceSpec: SharedElementSpec | null = explicitSource;
    let resolveTargetAfterCommit: (() => SharedElementSpec | null) | undefined;

    if (!routeChanged) {
      for (const handler of handlers.values()) {
        const prevKey = handler.getKey(prevLoc);
        const nextKey = handler.getKey(nextLoc);
        if (prevKey === null && nextKey !== null) {
          if (!sourceSpec) {
            sourceSpec = handler.resolveSpec(nextKey);
          }
          break;
        }
        if (prevKey !== null && nextKey === null) {
          const closingKey = prevKey;
          resolveTargetAfterCommit = () => handler.resolveSpec(closingKey);
          break;
        }
      }
    }

    const kind: "route" | "route-pop" | "shared" =
      explicitKind ??
      (routeChanged ? (action === NavigationType.Pop ? "route-pop" : "route") : "shared");

    runTransition({
      kind,
      source: sourceSpec,
      target: resolveTargetAfterCommit,
      update: commitState,
    });
  };

  return {
    coordinator: {
      managesRouterNavigation,
      runTransition,
      setPendingSource,
      setPendingKind,
      registerSharedHandler,
    },
    transitionLocation,
  };
}

/**
 * Single centralized transition helper hook.
 * No UI component should call `document.startViewTransition` or inspect View
 * Transitions browser support directly.
 */
export function useTransition() {
  const reducedMotion = useReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;

  const coordinator = useContext(TransitionCoordinatorContext);
  const routerNavigate = useNavigate();
  const location = useLocation();
  const isSupported = supportsViewTransitions();

  const fallbackEngine = useMemo(() => createCoordinator(() => reducedMotionRef.current), []);
  const activeCoordinator = coordinator ?? fallbackEngine.coordinator;

  const navigate = useCallback(
    (to: To | number, options?: TransitionNavigateOptions) => {
      if (typeof to === "number") {
        routerNavigate(to);
        return;
      }
      const { source, kind, ...navOptions } = options ?? {};
      if (coordinator?.managesRouterNavigation) {
        if (source !== undefined) coordinator.setPendingSource(source);
        if (kind !== undefined) coordinator.setPendingKind(kind);
        routerNavigate(to, navOptions);
        return;
      }
      // MemoryRouter / isolated test fallback: still wraps navigate in View Transition when supported.
      const resolved = resolvePath(to, location.pathname);
      const nextKind = kind ?? (resolved.pathname !== location.pathname ? "route" : "shared");
      activeCoordinator.runTransition({
        kind: nextKind,
        source,
        update: () => {
          routerNavigate(to, navOptions);
        },
      });
    },
    [activeCoordinator, coordinator, location.pathname, routerNavigate],
  );

  const runTransition = useCallback(
    (opts: TransitionRunOptions) => activeCoordinator.runTransition(opts),
    [activeCoordinator],
  );

  const registerSharedHandler = activeCoordinator.registerSharedHandler;

  const getSharedStyles = useCallback(
    (prefix: string, active = true): SharedStylesSet | undefined => {
      if (!active || reducedMotion || !isSupported) return undefined;
      return {
        card: { viewTransitionName: `${prefix}-card` },
        title: { viewTransitionName: `${prefix}-title` },
        glow: { viewTransitionName: `${prefix}-glow` },
      };
    },
    [isSupported, reducedMotion],
  );

  return {
    isSupported,
    reducedMotion,
    navigate,
    runTransition,
    registerSharedHandler,
    getSharedStyles,
  };
}
