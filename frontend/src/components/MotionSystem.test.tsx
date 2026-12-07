import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GlassCard, HeadlineReveal, Tabs } from "./index";
import { useCountUp } from "../lib/useCountUp";
import { useReducedMotion } from "../lib/useReducedMotion";
import { runSharedElementTransition } from "../lib/viewTransition";

function createMatchMediaMock(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const mql = {
    get matches() {
      return matches;
    },
    media: "(prefers-reduced-motion: reduce)",
    onchange: null,
    addEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) => {
      listeners.add(cb);
    },
    removeEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) => {
      listeners.delete(cb);
    },
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => true,
  };

  return {
    mql,
    setMatches(next: boolean) {
      matches = next;
      const evt = {
        matches: next,
        media: "(prefers-reduced-motion: reduce)",
      } as MediaQueryListEvent;
      for (const cb of listeners) cb(evt);
    },
  };
}

describe("Unified motion system", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("useReducedMotion tracks prefers-reduced-motion media query dynamically", () => {
    const mm = createMatchMediaMock(false);
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => mm.mql),
    );

    function Probe() {
      const reduced = useReducedMotion();
      return <span data-testid="reduced-probe">{reduced ? "reduced" : "motion"}</span>;
    }

    render(<Probe />);
    expect(screen.getByTestId("reduced-probe")).toHaveTextContent("motion");

    act(() => {
      mm.setMatches(true);
    });
    expect(screen.getByTestId("reduced-probe")).toHaveTextContent("reduced");
  });

  it("useCountUp snaps immediately to target when prefers-reduced-motion is active", () => {
    const mm = createMatchMediaMock(true);
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => mm.mql),
    );

    function Counter({ target }: { target: number }) {
      const value = useCountUp(target, 700);
      return <span data-testid="counter">{value.toFixed(1)}</span>;
    }

    const { rerender } = render(<Counter target={42.5} />);
    expect(screen.getByTestId("counter")).toHaveTextContent("42.5");

    rerender(<Counter target={108.3} />);
    expect(screen.getByTestId("counter")).toHaveTextContent("108.3");
  });

  it("HeadlineReveal exposes full accessible heading text and honors reduced motion", () => {
    const mm = createMatchMediaMock(false);
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => mm.mql),
    );

    render(<HeadlineReveal id="test-h1" text="Spend less. Answer faster." />);
    const h1 = screen.getByRole("heading", { level: 1, name: "Spend less. Answer faster." });
    expect(h1).toHaveAttribute("data-reduced-motion", "false");

    act(() => {
      mm.setMatches(true);
    });
    expect(h1).toHaveAttribute("data-reduced-motion", "true");
  });

  it("GlassCard sets stagger custom property and pressable attribute", () => {
    render(
      <GlassCard enterIndex={3} enterRole="hero" onClick={() => {}} pressable>
        Hero KPI
      </GlassCard>,
    );
    const card = screen.getByRole("button", { name: "Hero KPI" });
    expect(card).toHaveAttribute("data-pressable", "true");
    expect(card.style.getPropertyValue("--enter-index")).toBe("3");
  });

  it("Tabs renders a non-layout gliding indicator inside its tablist", () => {
    render(
      <Tabs
        ariaLabel="Motion tabs"
        items={[
          { id: "a", label: "First" },
          { id: "b", label: "Second" },
        ]}
        onChange={() => {}}
        value="a"
      />,
    );
    const tablist = screen.getByRole("tablist", { name: "Motion tabs" });
    expect(tablist.querySelector("[aria-hidden='true']")).toBeInTheDocument();
  });

  it("runSharedElementTransition uses startViewTransition when available and skips when reducedMotion is true", () => {
    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      return {
        finished: Promise.resolve(),
        ready: Promise.resolve(),
        updateCallbackDone: Promise.resolve(),
      };
    });
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      writable: true,
      value: startViewTransition,
    });

    const onUpdate = vi.fn();
    const usedVt = runSharedElementTransition({ reducedMotion: false, update: onUpdate });
    expect(usedVt).toBe(true);
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(onUpdate).toHaveBeenCalledTimes(1);

    const skippedVt = runSharedElementTransition({ reducedMotion: true, update: onUpdate });
    expect(skippedVt).toBe(false);
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(onUpdate).toHaveBeenCalledTimes(2);

    Reflect.deleteProperty(document, "startViewTransition");
  });
});
