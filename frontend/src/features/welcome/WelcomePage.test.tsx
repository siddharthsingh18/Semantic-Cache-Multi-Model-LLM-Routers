import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIMULATED_BENCHMARK } from "./welcomeData";
import { WelcomePage } from "./WelcomePage";

function mockMatchMedia(reducedMotion: boolean, finePointer = true) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("prefers-reduced-motion")
      ? reducedMotion
      : query.includes("pointer: fine")
        ? finePointer
        : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

describe("WelcomePage (/welcome)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders all 6 required sections with simulated numbers sourced strictly from eval/results.json", () => {
    mockMatchMedia(false, true);
    render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <WelcomePage />
      </MemoryRouter>,
    );

    // 1. Hero + primary CTAs
    expect(
      screen.getByRole("heading", { level: 1, name: "Cut LLM spend 90% without wrong answers." }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open live dashboard/i })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: /Inspect a prompt/i })).toHaveAttribute("href", "/ask");
    expect(screen.getByTestId("welcome-cursor-orb")).toBeInTheDocument();

    // Exact simulated metrics from eval/results.json
    const bodyText = document.body.textContent;
    expect(bodyText).toContain(SIMULATED_BENCHMARK.baselineLarge.costPer1kUsd);
    expect(bodyText).toContain(SIMULATED_BENCHMARK.routerCacheSlotGuard.costPer1kUsd);
    expect(bodyText).toContain(SIMULATED_BENCHMARK.routerCacheSlotGuard.accuracyPct);
    expect(bodyText).toContain(SIMULATED_BENCHMARK.routerCacheSlotGuard.p50Ms);
    expect(bodyText).toContain(SIMULATED_BENCHMARK.routerCacheSlotGuard.cacheHitRatePct);
    expect(bodyText).toContain(SIMULATED_BENCHMARK.routerCacheNoGuard.wrongCacheHitsMean);
    expect(bodyText).toContain("simulated");

    // 2. Features section
    expect(screen.getByRole("heading", { name: "Semantic Cache" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Slot Guard" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Cost-Aware Router" })).toBeInTheDocument();

    // 3. How it works (pinned story stage + interactive tabs)
    expect(
      screen.getByRole("heading", { name: /Follow a near-miss request through the lens/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /Stage 02 · Guard/i }));
    expect(
      screen.getByRole("heading", { name: /Slot Guard catches the Pro vs Team entity swap/i }),
    ).toBeInTheDocument();

    // 4. Pricing ("Run it yourself")
    expect(
      screen.getByRole("heading", { name: /Run it yourself\. Zero per-token markup\./i }),
    ).toBeInTheDocument();
    expect(screen.getByText("docker compose up --build")).toBeInTheDocument();

    // 5. FAQ
    expect(
      screen.getByRole("heading", { name: /Common engineering questions/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Why does semantic caching alone return wrong answers\?/i),
    ).toBeVisible();

    // 6. Footer
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
  });

  it("respects prefers-reduced-motion by disabling ScrollTrigger pinning and cursor tilt transforms", () => {
    mockMatchMedia(true, true);
    render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <WelcomePage />
      </MemoryRouter>,
    );

    const root = screen.getByRole("main").closest("[data-reduced-motion]");
    expect(root).toHaveAttribute("data-reduced-motion", "true");

    const storySection = document.getElementById("how-it-works");
    expect(storySection).toHaveAttribute("data-pinned", "false");

    const primaryCta = screen.getByRole("link", { name: /Open live dashboard/i });
    expect(primaryCta.style.transform).toBe("");
  });
});
