import { describe, expect, it } from "vitest";
import {
  buildFibonacciLattice,
  intersectRaySphere,
  ORB_FLOATS_PER_POINT,
  quatFromAxisAngle,
  QUAT_IDENTITY,
  selectOrbQualityTier,
} from "./orbMath";

describe("orbMath", () => {
  it("generates evenly spaced unit-length Fibonacci lattice points with no pole clumping", () => {
    const count = 4000;
    const pts = buildFibonacciLattice(count);
    expect(pts).toHaveLength(count * ORB_FLOATS_PER_POINT);

    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    for (let i = 0; i < count; i += 1) {
      const b = i * ORB_FLOATS_PER_POINT;
      const x = pts[b];
      const y = pts[b + 1];
      const z = pts[b + 2];
      const len = Math.hypot(x, y, z);
      expect(len).toBeCloseTo(1, 5);
      expect(pts[b + 3]).toBeGreaterThanOrEqual(0);
      expect(pts[b + 3]).toBeLessThanOrEqual(1);
      expect(pts[b + 4]).toBeGreaterThanOrEqual(0);
      expect(pts[b + 4]).toBeLessThanOrEqual(1);
      sumX += x;
      sumY += y;
      sumZ += z;
    }
    // Center of mass of uniform lattice is near (0, 0, 0)
    expect(Math.abs(sumX / count)).toBeLessThan(0.02);
    expect(Math.abs(sumY / count)).toBeLessThan(0.02);
    expect(Math.abs(sumZ / count)).toBeLessThan(0.02);

    // Adjacent points have even polar y step (2 / (N - 1))
    const dy = Math.abs(pts[1] - pts[ORB_FLOATS_PER_POINT + 1]);
    expect(dy).toBeCloseTo(2 / (count - 1), 6);
  });

  it("intersects rays accurately on the unit sphere in local rotated space", () => {
    const centerHit = intersectRaySphere(0, 0, 2.85, 0.45, 1.0, QUAT_IDENTITY);
    expect(centerHit).not.toBeNull();
    expect(centerHit![0]).toBeCloseTo(0, 5);
    expect(centerHit![1]).toBeCloseTo(0, 5);
    expect(centerHit![2]).toBeCloseTo(1, 5);

    // Rotated +90 deg around Y: world +Z camera-facing point maps to local -X
    const q90 = quatFromAxisAngle(0, 1, 0, Math.PI * 0.5);
    const rotHit = intersectRaySphere(0, 0, 2.85, 0.45, 1.0, q90);
    expect(rotHit).not.toBeNull();
    expect(Math.hypot(rotHit![0], rotHit![1], rotHit![2])).toBeCloseTo(1, 5);
    expect(rotHit![0]).toBeCloseTo(-1, 4);
    expect(rotHit![2]).toBeCloseTo(0, 4);

    // Edge outside silhouette returns null
    expect(intersectRaySphere(0.98, 0.98, 2.85, 0.45, 1.0, QUAT_IDENTITY)).toBeNull();
  });

  it("picks quality tier from cores, memory, saveData, GPU string, and frame time", () => {
    expect(
      selectOrbQualityTier({ hardwareConcurrency: 8, deviceMemory: 8, gpuRenderer: "Apple M3" }),
    ).toBe("high");
    expect(selectOrbQualityTier({ hardwareConcurrency: 4, deviceMemory: 4 })).toBe("medium");
    expect(selectOrbQualityTier({ saveData: true, hardwareConcurrency: 8 })).toBe("low");
    expect(selectOrbQualityTier({ gpuRenderer: "Google SwiftShader" })).toBe("low");
    expect(selectOrbQualityTier({ p95Ms: 25 })).toBe("low");
  });
});
