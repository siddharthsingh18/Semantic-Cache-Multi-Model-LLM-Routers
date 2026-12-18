import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import {
  computeDampingRatio,
  DEFAULT_SPRING_PRESETS,
  FIXED_TIMINGS,
  getExitDurationMs,
  getStaggerDelayMs,
  stepSpringValue,
} from "./motionLanguage";
import { MotionLabPage } from "../features/dev/MotionLabPage";

describe("motionLanguage presets & orchestration rules", () => {
  it("defines critically damped number spring and underdamped tactile presets", () => {
    const numberZeta = computeDampingRatio(DEFAULT_SPRING_PRESETS.number);
    expect(numberZeta).toBeGreaterThanOrEqual(0.99);
    expect(numberZeta).toBeLessThanOrEqual(1.02);

    expect(computeDampingRatio(DEFAULT_SPRING_PRESETS.snappy)).toBeLessThan(0.9);
    expect(computeDampingRatio(DEFAULT_SPRING_PRESETS.smooth)).toBeLessThan(0.9);
    expect(computeDampingRatio(DEFAULT_SPRING_PRESETS.soft)).toBeLessThan(0.85);
  });

  it("enforces 60% faster exits, parent lead, 8-item stagger cap, and zero stagger in dense tables", () => {
    expect(getExitDurationMs(FIXED_TIMINGS.changeMs)).toBe(180);
    expect(getExitDurationMs(FIXED_TIMINGS.heroMs)).toBe(420);

    expect(getStaggerDelayMs(0)).toBe(0);
    expect(getStaggerDelayMs(1, { childOfAnimatedParent: true })).toBe(90);
    expect(getStaggerDelayMs(7)).toBe(350);
    expect(getStaggerDelayMs(14)).toBe(350);
    expect(getStaggerDelayMs(3, { denseTable: true })).toBe(0);
  });

  it("integrates critically damped numeric spring without overshoot", () => {
    let state = { value: 0, velocity: 0 };
    let peak = 0;
    for (let i = 0; i < 120; i += 1) {
      state = stepSpringValue(state, 1, DEFAULT_SPRING_PRESETS.number, 1 / 60);
      peak = Math.max(peak, state.value);
    }
    expect(peak).toBeLessThanOrEqual(1.002);
    expect(state.value).toBeCloseTo(1, 2);
  });

  it("renders dev /lab preset sliders and telemetry readout", () => {
    render(
      <MemoryRouter
        future={{
          v7_startTransition: true,
          v7_relativeSplatPath: true,
        }}
      >
        <MotionLabPage />
      </MemoryRouter>,
    );
    expect(screen.getByText("Motion Language Tuner")).toBeInTheDocument();
    expect(screen.getByTestId("lab-frame-p50")).toBeInTheDocument();
    expect(screen.getByLabelText("Critically Damped stiffness")).toBeInTheDocument();
  });
});
