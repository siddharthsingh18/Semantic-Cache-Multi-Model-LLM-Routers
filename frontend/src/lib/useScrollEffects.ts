import { useEffect, useState, type RefObject } from "react";
import { useFrameBudget, useRegisterAnimation } from "./frameBudget";
import { useReducedMotion } from "./useReducedMotion";

/**
 * Returns true when CSS Scroll-Driven Animations (`animation-timeline: scroll()` and `view()`)
 * are supported by the current browser.
 */
export function supportsScrollTimeline(): boolean {
  return (
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("animation-timeline", "scroll()") &&
    CSS.supports("animation-timeline", "view()")
  );
}

/**
 * Tracks sticky header scroll state and fallback `--header-scroll` (0..1) progress
 * when CSS `animation-timeline: scroll()` is unavailable.
 */
export function useHeaderScrollEffect(
  headerRef: RefObject<HTMLElement | null>,
  rangePx = 96,
): { scrolled: boolean; nativeTimeline: boolean } {
  const reducedMotion = useReducedMotion();
  const nativeTimeline = supportsScrollTimeline();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let rafId = 0;

    const sync = () => {
      rafId = 0;
      const y = window.scrollY;
      const nextScrolled = y > 12;
      setScrolled((prev) => (prev === nextScrolled ? prev : nextScrolled));

      const el = headerRef.current;
      if (el) {
        if (reducedMotion || nativeTimeline) {
          el.style.removeProperty("--header-scroll");
        } else {
          const progress = Math.max(0, Math.min(1, y / Math.max(1, rangePx)));
          el.style.setProperty("--header-scroll", progress.toFixed(3));
        }
      }
    };

    const onScroll = () => {
      if (rafId !== 0) return;
      if (typeof window.requestAnimationFrame === "function") {
        rafId = window.requestAnimationFrame(sync);
      } else {
        sync();
      }
    };

    sync();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId !== 0 && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [headerRef, nativeTimeline, rangePx, reducedMotion]);

  return { scrolled, nativeTimeline };
}

/**
 * Fallback scroll parallax for the hero orb when `animation-timeline: view()` is unavailable
 * and reduced motion is off. Sets `--orb-parallax-y` directly via composited transform variable.
 */
export function useOrbParallax(ref: RefObject<HTMLElement | null>, maxOffsetPx = 22): void {
  const reducedMotion = useReducedMotion();
  const nativeTimeline = supportsScrollTimeline();
  const budget = useFrameBudget();
  const parallaxActive = !reducedMotion && budget.parallaxEnabled;

  useRegisterAnimation("orb-parallax", parallaxActive);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof window === "undefined") return;

    if (!parallaxActive || nativeTimeline) {
      el.style.removeProperty("--orb-parallax-y");
      return;
    }

    let active = true;
    let rafId = 0;
    let observer: IntersectionObserver | null = null;

    const update = () => {
      rafId = 0;
      if (!active || !ref.current) return;
      const y = window.scrollY;
      const progress = Math.max(0, Math.min(1, y / 420));
      ref.current.style.setProperty(
        "--orb-parallax-y",
        `${(-progress * maxOffsetPx).toFixed(2)}px`,
      );
    };

    const schedule = () => {
      if (rafId !== 0) return;
      if (typeof window.requestAnimationFrame === "function") {
        rafId = window.requestAnimationFrame(update);
      } else {
        update();
      }
    };

    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          active = entries.some((entry) => entry.isIntersecting);
          if (active) schedule();
        },
        { threshold: 0 },
      );
      observer.observe(el);
    }

    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });

    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (rafId !== 0 && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [maxOffsetPx, nativeTimeline, parallaxActive, ref]);
}

/**
 * Scroll-reveal state for cards entering the viewport.
 * Uses CSS `animation-timeline: view()` when supported, falling back to `IntersectionObserver`
 * when unsupported. Cards already visible or under `prefers-reduced-motion` stay immediately revealed.
 */
export function useScrollReveal(
  ref: RefObject<HTMLElement | null>,
  enabled = true,
): { revealed: boolean; nativeTimeline: boolean } {
  const reducedMotion = useReducedMotion();
  const nativeTimeline = supportsScrollTimeline();
  const [revealed, setRevealed] = useState(() => !enabled || reducedMotion || nativeTimeline);

  useEffect(() => {
    if (!enabled || reducedMotion || nativeTimeline) {
      setRevealed(true);
      return;
    }

    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setRevealed(true);
      return;
    }

    // Above-the-fold cards (or non-laid-out jsdom nodes without mocked off-screen rects) reveal immediately.
    const rect = el.getBoundingClientRect();
    const vh = typeof window !== "undefined" ? window.innerHeight || 720 : 720;
    if ((rect.height === 0 && rect.top === 0) || (rect.height > 0 && rect.top < vh * 0.96)) {
      setRevealed(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting || entry.boundingClientRect.top < vh)) {
          setRevealed(true);
          observer.disconnect();
        }
      },
      { threshold: 0.05, rootMargin: "0px 0px -4% 0px" },
    );
    observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, [enabled, nativeTimeline, reducedMotion, ref]);

  return { revealed, nativeTimeline };
}
