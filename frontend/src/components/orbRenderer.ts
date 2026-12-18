import {
  buildFibonacciLattice,
  ORB_FLOATS_PER_POINT,
  ORB_TIER_POINT_COUNTS,
  type OrbQualityTier,
  type Vec3,
} from "../lib/orbMath";
import {
  BLOOM_BLUR_FRAG_GLSL3,
  BLOOM_COMPOSITE_FRAG_GLSL3,
  BLOOM_QUAD_VERT_GLSL3,
  ORB_FRAG_GLSL3,
  ORB_VERT_GLSL3,
} from "./orbShaders";

export type Vec3Tuple = readonly [number, number, number];

export interface OrbRippleUniform {
  origin: Vec3;
  startTime: number; // < 0 means inactive
  strength: number;
  colorIndex: number; // 0 = teal (cache), 1 = amber (guard), 2 = violet (tap)
}

export interface OrbPaletteUniforms {
  violet: Vec3Tuple;
  magenta: Vec3Tuple;
  teal: Vec3Tuple;
  indigo: Vec3Tuple;
  amber: Vec3Tuple;
}

export interface OrbFrameUniforms {
  timeSec: number;
  breathPhase: number;
  breathRate: number;
  noiseScale: number;
  noiseSpeed: number;
  wobble: number;
  pointSize: number;
  dprScale: number;
  bloom: number;
  rippleSpeed: number;
  rippleWidth: number;
  rippleLife: number;
  rimStrength: number;
  hitBias: number;
  swell: number;
  crack: number;
  errorDim: number;
  shimmer: number;
  rotationMat3: Float32Array;
  lightDir: Vec3Tuple;
  ripples: readonly [OrbRippleUniform, OrbRippleUniform, OrbRippleUniform, OrbRippleUniform];
  palette: OrbPaletteUniforms;
}

export interface OrbWebGl2Pipeline {
  draw: (uniforms: OrbFrameUniforms) => number;
  resize: (width: number, height: number) => void;
  setQualityTier: (tier: OrbQualityTier) => void;
  getQualityTier: () => OrbQualityTier;
  destroy: () => void;
}
