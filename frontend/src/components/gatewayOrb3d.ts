import { Camera, Geometry, Mesh, Program, Renderer, Transform, Vec3 } from "ogl";
import { parseCssColorToRgb01 } from "./auroraShader";

export type OrbQualityTier = "high" | "medium" | "low";

export interface OrbReactionSignals {
  requestRateRpm: number;
  cacheHits: number;
  guardBlocks: number;
  largeCalls: number;
}

export interface OrbBudgetConstraints {
  particleMultiplier: number;
  shaderResolutionScale: number;
  glowBlurEnabled: boolean;
}

export interface Orb3DController {
  setSize: (cssSize: number) => void;
  setPointerTarget: (nx: number, ny: number) => void;
  setSignals: (signals: OrbReactionSignals) => void;
  setBudgetConstraints?: (constraints: OrbBudgetConstraints) => void;
  refreshThemeColors: () => void;
  setPaused: (paused: boolean) => void;
  dispose: () => void;
}

export interface CreateOrb3DOptions {
  canvas: HTMLCanvasElement;
  initialCssSize: number;
  initialSignals: OrbReactionSignals;
  onTierChange?: (tier: OrbQualityTier) => void;
  onContextLost?: () => void;
}

interface TierSpec {
  pointCount: number;
  maxDpr: number;
  pointSizeMul: number;
  pointAlphaMul: number;
  showBloom: boolean;
}

const MAX_POINTS = 24_000;

export const QUALITY_TIER_SPECS: Record<OrbQualityTier, TierSpec> = {
  high: {
    pointCount: 24_000,
    maxDpr: 2,
    pointSizeMul: 1.0,
    pointAlphaMul: 1.18,
    showBloom: true,
  },
  medium: {
    pointCount: 12_000,
    maxDpr: 1.5,
    pointSizeMul: 1.24,
    pointAlphaMul: 1.35,
    showBloom: true,
  },
  low: {
    pointCount: 4_500,
    maxDpr: 1,
    pointSizeMul: 1.55,
    pointAlphaMul: 1.85,
    showBloom: false,
  },
};

interface SpringState {
  value: number;
  target: number;
  velocity: number;
  stiffness: number;
  damping: number;
}

function createSpring(initial: number, stiffness: number, damping: number): SpringState {
  return { value: initial, target: initial, velocity: 0, stiffness, damping };
}

function stepSpring(s: SpringState, dt: number): number {
  const force = (s.target - s.value) * s.stiffness - s.velocity * s.damping;
  s.velocity += force * dt;
  s.value += s.velocity * dt;
  return s.value;
}

interface NavigatorCapabilities extends Navigator {
  deviceMemory?: number;
  connection?: { saveData?: boolean };
}

export function detectInitialQualityTier(): OrbQualityTier {
  if (typeof navigator === "undefined" || typeof window === "undefined") {
    return "medium";
  }
  const nav = navigator as NavigatorCapabilities;
  if (nav.connection?.saveData) {
    return "low";
  }
  const cores = nav.hardwareConcurrency || 4;
  const mem = nav.deviceMemory ?? 8;
  if (cores <= 2 || mem <= 2) {
    return "low";
  }
  if (cores <= 4 || mem <= 4 || window.innerWidth < 640) {
    return "medium";
  }
  return "high";
}

interface OrbThemePalette {
  violet: [number, number, number];
  magenta: [number, number, number];
  teal: [number, number, number];
  amber: [number, number, number];
  isLight: boolean;
}

function readThemeColors(): OrbThemePalette {
  const defaults: OrbThemePalette = {
    violet: [0.655, 0.545, 0.98], // #a78bfa
    magenta: [0.941, 0.671, 0.988], // #f0abfc
    teal: [0.369, 0.918, 0.831], // #5eead4
    amber: [0.992, 0.902, 0.541], // #fde68a
    isLight: false,
  };

  if (typeof window === "undefined" || typeof getComputedStyle !== "function") {
    return defaults;
  }

  const style = getComputedStyle(document.documentElement);
  const canvasRgb = parseCssColorToRgb01(
    style.getPropertyValue("--color-bg-canvas"),
    [0.035, 0.024, 0.071],
  );
  const canvasLuma = 0.2126 * canvasRgb[0] + 0.7152 * canvasRgb[1] + 0.0722 * canvasRgb[2];

  const violet = parseCssColorToRgb01(
    style.getPropertyValue("--color-accent-primary"),
    defaults.violet,
  );
  const magenta = parseCssColorToRgb01(
    style.getPropertyValue("--color-accent-secondary"),
    defaults.magenta,
  );
  const teal = parseCssColorToRgb01(style.getPropertyValue("--color-accent-teal"), defaults.teal);
  const amber = parseCssColorToRgb01(
    style.getPropertyValue("--color-status-warning"),
    defaults.amber,
  );

  return {
    violet: [violet[0], violet[1], violet[2]],
    magenta: [magenta[0], magenta[1], magenta[2]],
    teal: [teal[0], teal[1], teal[2]],
    amber: [amber[0], amber[1], amber[2]],
    isLight: canvasLuma > 0.4,
  };
}

/**
 * Builds a subdivided unit icosphere (subdivisions=3 -> 642 vertices, 1,280 triangles)
 * for smooth vertex-displaced Fresnel core shading.
 */
function buildIcosphereGeometry(gl: Renderer["gl"], subdivisions = 3): Geometry {
  const t = (1 + Math.sqrt(5)) / 2;
  const vertices: number[] = [
    -1,
    t,
    0,
    1,
    t,
    0,
    -1,
    -t,
    0,
    1,
    -t,
    0,
    0,
    -1,
    t,
    0,
    1,
    t,
    0,
    -1,
    -t,
    0,
    1,
    -t,
    t,
    0,
    -1,
    t,
    0,
    1,
    -t,
    0,
    -1,
    -t,
    0,
    1,
  ];

  for (let i = 0; i < vertices.length; i += 3) {
    const len = Math.hypot(vertices[i], vertices[i + 1], vertices[i + 2]);
    vertices[i] /= len;
    vertices[i + 1] /= len;
    vertices[i + 2] /= len;
  }

  let faces: number[] = [
    0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1,
    8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1,
  ];

  const midpointCache = new Map<string, number>();
  const getMidpoint = (i1: number, i2: number): number => {
    const key = i1 < i2 ? `${String(i1)}_${String(i2)}` : `${String(i2)}_${String(i1)}`;
    const cached = midpointCache.get(key);
    if (cached !== undefined) return cached;

    const mx = (vertices[i1 * 3] + vertices[i2 * 3]) * 0.5;
    const my = (vertices[i1 * 3 + 1] + vertices[i2 * 3 + 1]) * 0.5;
    const mz = (vertices[i1 * 3 + 2] + vertices[i2 * 3 + 2]) * 0.5;
    const len = Math.hypot(mx, my, mz) || 1;
    const idx = vertices.length / 3;
    vertices.push(mx / len, my / len, mz / len);
    midpointCache.set(key, idx);
    return idx;
  };

  for (let s = 0; s < subdivisions; s += 1) {
    const nextFaces: number[] = [];
    for (let i = 0; i < faces.length; i += 3) {
      const a = faces[i];
      const b = faces[i + 1];
      const c = faces[i + 2];
      const ab = getMidpoint(a, b);
      const bc = getMidpoint(b, c);
      const ca = getMidpoint(c, a);
      nextFaces.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }
    faces = nextFaces;
  }

  return new Geometry(gl, {
    position: { size: 3, data: new Float32Array(vertices) },
    index: { data: new Uint16Array(faces) },
  });
}

/**
 * Generates 24,000 unit-sphere points ordered via the R2 quasi-random low-discrepancy
 * sequence so any prefix (4.5k / 12k / 24k) covers the sphere uniformly with zero pop on tier switch.
 */
function buildOrbitalPointsGeometry(gl: Renderer["gl"], maxCount: number): Geometry {
  const positions = new Float32Array(maxCount * 3);
  const seeds = new Float32Array(maxCount * 3);

  const a1 = 0.7548776662466927;
  const a2 = 0.5698402909980532;
  const twoPi = Math.PI * 2;

  for (let i = 0; i < maxCount; i += 1) {
    const u = ((i + 0.5) * a1) % 1;
    const v = ((i + 0.5) * a2) % 1;

    const y = 1 - 2 * v;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = twoPi * u;
    const x = Math.cos(theta) * r;
    const z = Math.sin(theta) * r;

    const idx = i * 3;
    positions[idx] = x;
    positions[idx + 1] = y;
    positions[idx + 2] = z;

    seeds[idx] = (theta + y * 1.9) % twoPi; // harmonic phase
    seeds[idx + 1] = (u * 3.7 + v * 2.3) % 1; // iridescent band mix
    seeds[idx + 2] = 0.97 + (((i * 0.61803398875) % 1) - 0.5) * 0.14; // radial shell layer
  }

  return new Geometry(gl, {
    position: { size: 3, data: positions },
    aSeed: { size: 3, data: seeds },
  });
}

function buildBloomQuadGeometry(gl: Renderer["gl"]): Geometry {
  const positions = new Float32Array([
    -1.95, -1.95, 0, 1.95, -1.95, 0, -1.95, 1.95, 0, 1.95, 1.95, 0,
  ]);
  const uvs = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
  const indices = new Uint16Array([0, 1, 2, 2, 1, 3]);

  return new Geometry(gl, {
    position: { size: 3, data: positions },
    uv: { size: 2, data: uvs },
    index: { data: indices },
  });
}

const CORE_VERTEX = /* glsl */ `
attribute vec3 position;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform float uTime;
uniform float uBreathPhase;
uniform float uSwell;
uniform float uRippleIntensity;
uniform float uRippleFront;
uniform float uCrackIntensity;
uniform float uCrackSeed;

varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocalPos;
varying float vRippleBand;
varying float vCrackLine;

float waveField(vec3 p, float t) {
  float w1 = sin(p.x * 3.2 + t * 0.9) * cos(p.y * 2.8 - t * 0.7) * sin(p.z * 3.4 + t * 0.6);
  float w2 = sin(p.y * 5.1 - t * 1.1 + p.z * 2.4) * 0.45;
  return w1 + w2;
}

float crackPattern(vec3 p, float seed) {
  float fissure = sin(p.x * 6.8 + sin(p.y * 4.6 + seed) * 2.1) + 0.42 * cos(p.z * 8.4 - seed * 1.3);
  return 1.0 - smoothstep(0.0, 0.14, abs(fissure));
}

void main() {
  vec3 dir = normalize(position);
  float field = waveField(dir, uBreathPhase);
  float breathPulse = sin(uBreathPhase) * 0.032;

  float rippleDist = abs(dir.y - uRippleFront);
  float rippleBand = exp(-rippleDist * rippleDist * 26.0) * uRippleIntensity;
  float crackLine = crackPattern(dir, uCrackSeed);

  float radius =
    0.86 +
    breathPulse +
    uSwell * 0.12 +
    field * (0.048 + uSwell * 0.03) +
    rippleBand * 0.065 +
    crackLine * uCrackIntensity * 0.055;

  vec3 displaced = dir * radius;

  // Perturbed surface normal for crisp iridescent Fresnel shading
  float eps = 0.03;
  vec3 tx = normalize(cross(abs(dir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), dir));
  vec3 ty = normalize(cross(dir, tx));
  float fX = waveField(normalize(dir + tx * eps), uBreathPhase);
  float fY = waveField(normalize(dir + ty * eps), uBreathPhase);
  vec3 localNormal = normalize(dir - (tx * (fX - field) + ty * (fY - field)) * 0.75);

  vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
  vNormal = normalize(normalMatrix * localNormal);
  vViewPos = -mvPos.xyz;
  vLocalPos = dir;
  vRippleBand = rippleBand;
  vCrackLine = crackLine;

  gl_Position = projectionMatrix * mvPos;
}
`;

const CORE_FRAGMENT = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uSwell;
uniform float uCrackIntensity;
uniform vec3 uViolet;
uniform vec3 uMagenta;
uniform vec3 uTeal;
uniform vec3 uAmber;

varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocalPos;
varying float vRippleBand;
varying float vCrackLine;

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(vViewPos);
  float ndotv = clamp(dot(N, V), 0.0, 1.0);

  // Fresnel rim light + soft atmospheric interior
  float fresnel = pow(1.0 - ndotv, 2.35);
  float iridPhase = vLocalPos.y * 0.55 + vLocalPos.x * 0.4 + sin(uTime * 0.45 + vLocalPos.z * 2.2) * 0.25;

  vec3 gradA = mix(uViolet, uMagenta, smoothstep(-0.45, 0.45, iridPhase + (1.0 - ndotv) * 0.35));
  vec3 baseColor = mix(gradA, uTeal, smoothstep(0.1, 0.85, fresnel * 0.85 + vLocalPos.y * 0.25 + 0.15));

  // Specular optical highlight
  vec3 L = normalize(vec3(0.45, 0.85, 0.65));
  vec3 H = normalize(L + V);
  float spec = pow(clamp(dot(N, H), 0.0, 1.0), 28.0) * 0.55;

  vec3 color = baseColor * (0.28 + 1.05 * fresnel) + vec3(spec) * mix(uViolet, uTeal, 0.5);

  // Large-model swell enriches violet-magenta saturation
  color = mix(color, uViolet * 1.15 + uMagenta * 0.35, clamp(uSwell * 0.45, 0.0, 0.55));

  // Cache-hit teal ripple across surface
  color += uTeal * vRippleBand * 1.45;

  // Slot-guard amber crack of light
  float crackGlow = vCrackLine * uCrackIntensity;
  color += uAmber * crackGlow * 1.9;

  // Depth fade toward rear edge
  float depthFade = smoothstep(-0.65, 0.85, -vViewPos.z + 2.8);
  float alpha = clamp(0.14 + fresnel * 0.72 + vRippleBand * 0.4 + crackGlow * 0.75, 0.0, 0.96) * depthFade;

  gl_FragColor = vec4(color, alpha);
}
`;

const POINTS_VERTEX = /* glsl */ `
attribute vec3 position;
attribute vec3 aSeed;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform float uTime;
uniform float uBreathPhase;
uniform float uSwell;
uniform float uRippleIntensity;
uniform float uRippleFront;
uniform float uCrackIntensity;
uniform float uCrackSeed;
uniform float uViewportHeight;
uniform float uPointSizeMul;

varying float vDepthFade;
varying float vFresnel;
varying float vBandMix;
varying float vRippleBand;
varying float vCrackLine;

void main() {
  vec3 dir = normalize(position);
  float phase = aSeed.x;
  float bandMix = aSeed.y;
  float shellOffset = aSeed.z;

  float harmonic = 0.045 * sin(phase * 2.5 + uBreathPhase * 1.25 + dir.y * 3.8);
  float breath = sin(uBreathPhase) * 0.036;

  float rippleDist = abs(dir.y - uRippleFront);
  float rippleBand = exp(-rippleDist * rippleDist * 22.0) * uRippleIntensity;

  float fissure = sin(dir.x * 6.8 + sin(dir.y * 4.6 + uCrackSeed) * 2.1) + 0.42 * cos(dir.z * 8.4 - uCrackSeed * 1.3);
  float crackLine = 1.0 - smoothstep(0.0, 0.14, abs(fissure));

  float radius =
    shellOffset * (0.94 + breath + uSwell * 0.13 + harmonic) +
    rippleBand * 0.085 +
    crackLine * uCrackIntensity * 0.065;

  vec3 pos = dir * radius;
  vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
  vec3 viewNormal = normalize(normalMatrix * dir);
  vec3 viewDir = normalize(-mvPos.xyz);

  float fresnel = pow(1.0 - clamp(abs(dot(viewNormal, viewDir)), 0.0, 1.0), 1.7);
  float depthFade = smoothstep(-1.15, 0.85, mvPos.z + 2.85);

  vDepthFade = depthFade;
  vFresnel = fresnel;
  vBandMix = bandMix;
  vRippleBand = rippleBand;
  vCrackLine = crackLine;

  float baseSize = (1.55 + depthFade * 1.45 + fresnel * 0.85) * (uViewportHeight / 340.0);
  baseSize *= (1.0 + uSwell * 0.22 + rippleBand * 0.45 + crackLine * uCrackIntensity * 0.5) * uPointSizeMul;

  gl_PointSize = clamp(baseSize, 1.2, 16.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const POINTS_FRAGMENT = /* glsl */ `
precision highp float;

uniform float uSwell;
uniform float uCrackIntensity;
uniform float uPointAlphaMul;
uniform vec3 uViolet;
uniform vec3 uMagenta;
uniform vec3 uTeal;
uniform vec3 uAmber;

varying float vDepthFade;
varying float vFresnel;
varying float vBandMix;
varying float vRippleBand;
varying float vCrackLine;

void main() {
  vec2 centered = gl_PointCoord - 0.5;
  float r2 = dot(centered, centered) * 4.0;
  if (r2 > 1.0) discard;

  float radial = exp(-r2 * 3.4);

  // Iridescent violet -> magenta -> teal gradient
  vec3 c1 = mix(uViolet, uMagenta, smoothstep(0.1, 0.65, vBandMix));
  vec3 color = mix(c1, uTeal, smoothstep(0.55, 0.98, vBandMix + vFresnel * 0.35));

  // Fresnel rim brightness boost
  color *= 0.82 + vFresnel * 0.65;

  // Large-model swell shifts toward luminous violet
  color = mix(color, uViolet * 1.25, clamp(uSwell * 0.35, 0.0, 0.45));

  // Teal ripple & amber crack flashes
  color = mix(color, uTeal * 1.35, clamp(vRippleBand * 0.85, 0.0, 0.95));
  float crackGlow = vCrackLine * uCrackIntensity;
  color = mix(color, uAmber * 1.5, clamp(crackGlow, 0.0, 1.0));

  float alpha = radial * (0.24 + vDepthFade * 0.56 + vFresnel * 0.22) * uPointAlphaMul;
  alpha = clamp(alpha + (vRippleBand * 0.35 + crackGlow * 0.55) * radial, 0.0, 1.0);

  gl_FragColor = vec4(color, alpha);
}
`;

const BLOOM_VERTEX = /* glsl */ `
attribute vec3 position;
attribute vec2 uv;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform float uSwell;
uniform float uBreathPhase;

varying vec2 vUv;

void main() {
  vUv = uv;
  float scale = 1.0 + sin(uBreathPhase) * 0.03 + uSwell * 0.14;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position * scale, 1.0);
}
`;

const BLOOM_FRAGMENT = /* glsl */ `
precision highp float;

uniform float uSwell;
uniform float uRippleIntensity;
uniform float uCrackIntensity;
uniform vec3 uViolet;
uniform vec3 uMagenta;
uniform vec3 uTeal;
uniform vec3 uAmber;

varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float halo = exp(-r * r * 3.8) * (1.0 - smoothstep(0.65, 1.0, r));
  vec3 base = mix(uMagenta * 0.7, uViolet, smoothstep(0.15, 0.85, r));
  base = mix(base, uTeal, clamp(uRippleIntensity * 0.55, 0.0, 0.6));
  base = mix(base, uAmber, clamp(uCrackIntensity * 0.45, 0.0, 0.5));

  float intensity = 0.22 + uSwell * 0.18 + uRippleIntensity * 0.14 + uCrackIntensity * 0.18;
  gl_FragColor = vec4(base * intensity, halo * intensity);
}
`;

export function createGatewayOrb3D({
  canvas,
  initialCssSize,
  initialSignals,
  onTierChange,
  onContextLost,
}: CreateOrb3DOptions): Orb3DController | null {
  const initialTier = detectInitialQualityTier();
  let activeTier: OrbQualityTier = initialTier;
  onTierChange?.(activeTier);

  let renderer: Renderer;
  try {
    renderer = new Renderer({
      canvas,
      width: initialCssSize,
      height: initialCssSize,
      dpr: Math.min(QUALITY_TIER_SPECS[activeTier].maxDpr, window.devicePixelRatio || 1),
      alpha: true,
      premultipliedAlpha: false,
      antialias: true,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
    });
  } catch {
    return null;
  }

  const gl = renderer.gl;
  if (typeof gl.isContextLost === "function" && gl.isContextLost()) {
    return null;
  }

  // Detect software/throttled WebGL renderers (e.g. SwiftShader) so initial draw avoids blocking main thread
  let softwareGl = false;
  try {
    const rendererStr = String(gl.getParameter(gl.RENDERER) ?? "");
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const unmasked = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? "") : "";
    const probe = `${rendererStr} ${unmasked}`.toLowerCase();
    softwareGl =
      probe.includes("swiftshader") || probe.includes("llvmpipe") || probe.includes("software");
  } catch {
    softwareGl = false;
  }

  if (softwareGl && activeTier !== "low") {
    activeTier = "low";
    onTierChange?.(activeTier);
  }
  const effectiveInitialTier: OrbQualityTier = softwareGl ? "low" : initialTier;
  const allocatedPointCount = QUALITY_TIER_SPECS[effectiveInitialTier].pointCount;

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    onContextLost?.();
  };
  canvas.addEventListener("webglcontextlost", handleContextLost);

  const camera = new Camera(gl, { fov: 36, near: 0.1, far: 20 });
  camera.position.set(0, 0, 3.6);

  const scene = new Transform();
  const orbGroup = new Transform();
  orbGroup.setParent(scene);

  let targetTheme = readThemeColors();
  let colorSyncUntil = 0;

  // Shared reactive uniform values
  const uTime = { value: 0 };
  const uBreathPhase = { value: 0 };
  const uSwell = { value: 0 };
  const uRippleIntensity = { value: 0 };
  const uRippleFront = { value: 1.2 };
  const uCrackIntensity = { value: 0 };
  const uCrackSeed = { value: 0.7 };
  const uViewportHeight = { value: initialCssSize * renderer.dpr };
  const uPointSizeMul = { value: QUALITY_TIER_SPECS[activeTier].pointSizeMul };
  const uPointAlphaMul = { value: QUALITY_TIER_SPECS[activeTier].pointAlphaMul };
  const uViolet = { value: new Vec3(...targetTheme.violet) };
  const uMagenta = { value: new Vec3(...targetTheme.magenta) };
  const uTeal = { value: new Vec3(...targetTheme.teal) };
  const uAmber = { value: new Vec3(...targetTheme.amber) };

  const bloomGeometry = buildBloomQuadGeometry(gl);
  const bloomProgram = new Program(gl, {
    vertex: BLOOM_VERTEX,
    fragment: BLOOM_FRAGMENT,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    cullFace: false,
    uniforms: {
      uSwell,
      uBreathPhase,
      uRippleIntensity,
      uCrackIntensity,
      uViolet,
      uMagenta,
      uTeal,
      uAmber,
    },
  });
  bloomProgram.setBlendFunc(gl.SRC_ALPHA, targetTheme.isLight ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
  const bloomMesh = new Mesh(gl, { geometry: bloomGeometry, program: bloomProgram });
  bloomMesh.renderOrder = -1;
  bloomMesh.visible = QUALITY_TIER_SPECS[activeTier].showBloom;
  bloomMesh.setParent(scene);

  const coreGeometry = buildIcosphereGeometry(gl, activeTier === "low" ? 2 : 3);
  const coreProgram = new Program(gl, {
    vertex: CORE_VERTEX,
    fragment: CORE_FRAGMENT,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    cullFace: gl.BACK,
    uniforms: {
      uTime,
      uBreathPhase,
      uSwell,
      uRippleIntensity,
      uRippleFront,
      uCrackIntensity,
      uCrackSeed,
      uViolet,
      uMagenta,
      uTeal,
      uAmber,
    },
  });
  coreProgram.setBlendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  const coreMesh = new Mesh(gl, { geometry: coreGeometry, program: coreProgram });
  coreMesh.renderOrder = 0;
  coreMesh.setParent(orbGroup);

  const pointsGeometry = buildOrbitalPointsGeometry(gl, allocatedPointCount);
  pointsGeometry.setDrawRange(
    0,
    Math.min(allocatedPointCount, QUALITY_TIER_SPECS[activeTier].pointCount),
  );
  const pointsProgram = new Program(gl, {
    vertex: POINTS_VERTEX,
    fragment: POINTS_FRAGMENT,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    cullFace: false,
    uniforms: {
      uTime,
      uBreathPhase,
      uSwell,
      uRippleIntensity,
      uRippleFront,
      uCrackIntensity,
      uCrackSeed,
      uViewportHeight,
      uPointSizeMul,
      uPointAlphaMul,
      uViolet,
      uMagenta,
      uTeal,
      uAmber,
    },
  });
  pointsProgram.setBlendFunc(gl.SRC_ALPHA, targetTheme.isLight ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
  const pointsMesh = new Mesh(gl, {
    geometry: pointsGeometry,
    program: pointsProgram,
    mode: gl.POINTS,
  });
  pointsMesh.renderOrder = 1;
  pointsMesh.setParent(orbGroup);

  if (
    !gl.getProgramParameter(bloomProgram.program, gl.LINK_STATUS) ||
    !gl.getProgramParameter(coreProgram.program, gl.LINK_STATUS) ||
    !gl.getProgramParameter(pointsProgram.program, gl.LINK_STATUS)
  ) {
    bloomGeometry.remove();
    bloomProgram.remove();
    coreGeometry.remove();
    coreProgram.remove();
    pointsGeometry.remove();
    pointsProgram.remove();
    return null;
  }

  // Spring-damped reactive state
  const pointerTiltX = createSpring(0, 110, 14);
  const pointerTiltY = createSpring(0, 110, 14);
  const rateSpring = createSpring(initialSignals.requestRateRpm, 36, 12);
  const swellSpring = createSpring(0, 90, 12);
  const rippleSpring = createSpring(0, 85, 13);
  const crackSpring = createSpring(0, 180, 16);
  const sizeMulSpring = createSpring(QUALITY_TIER_SPECS[activeTier].pointSizeMul, 80, 16);
  const alphaMulSpring = createSpring(QUALITY_TIER_SPECS[activeTier].pointAlphaMul, 80, 16);

  let prevCounts = {
    cacheHits: initialSignals.cacheHits,
    guardBlocks: initialSignals.guardBlocks,
    largeCalls: initialSignals.largeCalls,
  };

  let cssSize = initialCssSize;
  let rippleTravel = 1.2;
  let idleTime = 0;
  let spinY = 0.4;
  let breathPhase = 0;
  let paused = false;
  let disposed = false;
  let rafId = 0;
  let lastFrameNow = performance.now();

  // Adaptive frame-time monitor for smooth tier switching
  let emaFrameMs = 16.6;
  let emaWorkMs = 1.0;
  let slowStreak = 0;
  let fastStreak = 0;
  let extParticleMul = 1;
  let extShaderScale = 1;
  let extGlowBlur = true;

  const syncBudgetRendering = () => {
    const spec = QUALITY_TIER_SPECS[activeTier];
    const targetPts = Math.max(
      900,
      Math.min(MAX_POINTS, Math.round(spec.pointCount * extParticleMul)),
    );
    pointsGeometry.setDrawRange(0, targetPts);
    sizeMulSpring.target = spec.pointSizeMul * (extParticleMul < 0.6 ? 1.2 : 1);
    alphaMulSpring.target = spec.pointAlphaMul * (extParticleMul < 0.6 ? 1.25 : 1);
    bloomMesh.visible = spec.showBloom && extGlowBlur;

    const nextDpr = Math.max(
      0.5,
      Math.min(spec.maxDpr * extShaderScale, (window.devicePixelRatio || 1) * extShaderScale),
    );
    if (Math.abs(renderer.dpr - nextDpr) > 0.01) {
      renderer.dpr = nextDpr;
      renderer.setSize(cssSize, cssSize);
      uViewportHeight.value = cssSize * nextDpr;
    }
  };

  const applyTier = (nextTier: OrbQualityTier) => {
    if (nextTier === activeTier) return;
    activeTier = nextTier;
    syncBudgetRendering();
    onTierChange?.(nextTier);
  };

  const renderFrame = (now: number) => {
    if (disposed) return;

    const rawDeltaMs = now - lastFrameNow;
    lastFrameNow = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDeltaMs / 1000));
    const workStart = performance.now();

    // Gentle idle drift + smoothed breathing cadence driven by request rate
    idleTime += dt;
    const smoothedRate = Math.max(0, stepSpring(rateSpring, dt));
    const rateBoost = Math.min(2.8, smoothedRate / 85);
    breathPhase += dt * (1.15 + rateBoost * 1.45);
    spinY += dt * (0.16 + rateBoost * 0.14);

    // Decay impulse targets softly toward 0
    swellSpring.target = Math.max(0, swellSpring.target - dt * 0.85);
    rippleSpring.target = Math.max(0, rippleSpring.target - dt * 0.9);
    crackSpring.target = Math.max(0, crackSpring.target - dt * 2.2);

    const tx = stepSpring(pointerTiltX, dt);
    const ty = stepSpring(pointerTiltY, dt);
    const swell = Math.max(0, stepSpring(swellSpring, dt));
    const rippleIntensity = Math.max(0, stepSpring(rippleSpring, dt));
    const crackIntensity = Math.max(0, stepSpring(crackSpring, dt));
    const sizeMul = Math.max(0.6, stepSpring(sizeMulSpring, dt));
    const alphaMul = Math.max(0.6, stepSpring(alphaMulSpring, dt));

    if (rippleIntensity > 0.01) {
      rippleTravel = Math.max(-1.2, rippleTravel - dt * 1.9);
    } else {
      rippleTravel = 1.2;
    }

    const idleDriftX = Math.sin(idleTime * 0.42) * 0.08;
    const idleDriftZ = Math.cos(idleTime * 0.31) * 0.05;

    orbGroup.rotation.y = spinY + tx * 0.65;
    orbGroup.rotation.x = 0.22 + idleDriftX - ty * 0.55;
    orbGroup.rotation.z = idleDriftZ + tx * 0.12;

    uTime.value = idleTime;
    uBreathPhase.value = breathPhase;
    uSwell.value = swell;
    uRippleIntensity.value = rippleIntensity;
    uRippleFront.value = rippleTravel;
    uCrackIntensity.value = crackIntensity;
    uPointSizeMul.value = sizeMul;
    uPointAlphaMul.value = alphaMul;

    if (colorSyncUntil > now) {
      targetTheme = readThemeColors();
      const dstBlend = targetTheme.isLight ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE;
      bloomProgram.setBlendFunc(gl.SRC_ALPHA, dstBlend);
      pointsProgram.setBlendFunc(gl.SRC_ALPHA, dstBlend);
    }

    const colorLerp = Math.min(1, 1 - Math.exp(-dt * 7.5));
    const lerpVec3 = (vec: Vec3, target: [number, number, number]) => {
      vec.x += (target[0] - vec.x) * colorLerp;
      vec.y += (target[1] - vec.y) * colorLerp;
      vec.z += (target[2] - vec.z) * colorLerp;
    };
    lerpVec3(uViolet.value, targetTheme.violet);
    lerpVec3(uMagenta.value, targetTheme.magenta);
    lerpVec3(uTeal.value, targetTheme.teal);
    lerpVec3(uAmber.value, targetTheme.amber);

    renderer.render({ scene, camera });

    // Measure frame cadence & render work for quality tier adaptation
    if (rawDeltaMs > 4 && rawDeltaMs < 120) {
      const workMs = performance.now() - workStart;
      emaFrameMs = emaFrameMs * 0.9 + rawDeltaMs * 0.1;
      emaWorkMs = emaWorkMs * 0.9 + workMs * 0.1;

      if (emaFrameMs > 25 || emaWorkMs > 10) {
        slowStreak += 1;
        fastStreak = 0;
        if (slowStreak >= 30) {
          slowStreak = 0;
          if (activeTier === "high") applyTier("medium");
          else if (activeTier === "medium") applyTier("low");
        }
      } else if (emaFrameMs < 18 && emaWorkMs < 3.5) {
        fastStreak += 1;
        slowStreak = 0;
        if (fastStreak >= 120 && activeTier !== initialTier) {
          fastStreak = 0;
          if (activeTier === "low") applyTier("medium");
          else if (activeTier === "medium" && initialTier === "high") applyTier("high");
        }
      } else {
        slowStreak = Math.max(0, slowStreak - 1);
        fastStreak = Math.max(0, fastStreak - 1);
      }
    }
  };

  let lastRafDrawNow = 0;
  const loop = (now: number) => {
    if (disposed || paused) {
      rafId = 0;
      return;
    }
    const minIntervalMs = softwareGl ? 66 : activeTier === "low" || emaWorkMs > 8 ? 33 : 0;
    if (minIntervalMs > 0 && now - lastRafDrawNow + 2 < minIntervalMs) {
      rafId = window.requestAnimationFrame(loop);
      return;
    }
    lastRafDrawNow = now;
    renderFrame(now);
    rafId = window.requestAnimationFrame(loop);
  };

  renderFrame(performance.now());
  rafId = window.requestAnimationFrame(loop);

  return {
    setSize(nextCssSize: number) {
      if (disposed) return;
      cssSize = Math.max(120, nextCssSize);
      const spec = QUALITY_TIER_SPECS[activeTier];
      const nextDpr = Math.min(spec.maxDpr, window.devicePixelRatio || 1);
      renderer.dpr = nextDpr;
      renderer.setSize(cssSize, cssSize);
      camera.perspective({ aspect: 1 });
      uViewportHeight.value = cssSize * nextDpr;
    },
    setPointerTarget(nx: number, ny: number) {
      pointerTiltX.target = Math.max(-1, Math.min(1, nx));
      pointerTiltY.target = Math.max(-1, Math.min(1, ny));
    },
    setBudgetConstraints(constraints: OrbBudgetConstraints) {
      if (disposed) return;
      extParticleMul = Math.max(0.1, Math.min(1, constraints.particleMultiplier));
      extShaderScale = Math.max(0.5, Math.min(1, constraints.shaderResolutionScale));
      extGlowBlur = constraints.glowBlurEnabled;
      syncBudgetRendering();
    },
    refreshThemeColors() {
      if (disposed) return;
      colorSyncUntil = performance.now() + 820;
      targetTheme = readThemeColors();
      const dstBlend = targetTheme.isLight ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE;
      bloomProgram.setBlendFunc(gl.SRC_ALPHA, dstBlend);
      pointsProgram.setBlendFunc(gl.SRC_ALPHA, dstBlend);
      if (paused) {
        renderFrame(performance.now());
      }
    },
    setSignals(signals: OrbReactionSignals) {
      rateSpring.target = Math.max(0, signals.requestRateRpm);
      if (signals.cacheHits > prevCounts.cacheHits) {
        rippleSpring.target = 1.0;
        rippleSpring.velocity = Math.max(rippleSpring.velocity, 3.5);
        rippleTravel = 1.1;
      }
      if (signals.guardBlocks > prevCounts.guardBlocks) {
        crackSpring.target = 1.0;
        crackSpring.velocity = Math.max(crackSpring.velocity, 6.0);
        uCrackSeed.value = (uCrackSeed.value + 1.37) % (Math.PI * 2);
      }
      if (signals.largeCalls > prevCounts.largeCalls) {
        swellSpring.target = 1.0;
        swellSpring.velocity = Math.max(swellSpring.velocity, 3.0);
      }
      prevCounts = {
        cacheHits: signals.cacheHits,
        guardBlocks: signals.guardBlocks,
        largeCalls: signals.largeCalls,
      };
    },
    setPaused(nextPaused: boolean) {
      if (disposed || paused === nextPaused) return;
      paused = nextPaused;
      if (paused) {
        if (rafId !== 0) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        lastFrameNow = performance.now();
        if (rafId === 0) {
          rafId = window.requestAnimationFrame(loop);
        }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      bloomGeometry.remove();
      bloomProgram.remove();
      coreGeometry.remove();
      coreProgram.remove();
      pointsGeometry.remove();
      pointsProgram.remove();
      const loseExt = gl.getExtension("WEBGL_lose_context");
      loseExt?.loseContext();
    },
  };
}
