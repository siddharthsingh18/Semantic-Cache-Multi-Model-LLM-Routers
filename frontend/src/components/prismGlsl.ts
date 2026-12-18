export const SCENE_QUAD_VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const SCENE_BEAM_FRAG = `
precision mediump float;
varying vec2 vUv;

uniform float uTime;
uniform vec2 uResolution;
uniform float uRate;
uniform float uCacheShare;
uniform float uSmallShare;
uniform float uLargeShare;
uniform float uHitPulse;
uniform float uBlockPulse;
uniform float uErrorPulse;
uniform float uLargePulse;
uniform vec3 uBase;
uniform vec3 uTeal;
uniform vec3 uViolet;
uniform vec3 uIndigo;
uniform vec3 uAmber;
uniform vec3 uRose;

float beamProfile(vec2 p, vec2 a, vec2 b, float width) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(0.0001, dot(ba, ba)), 0.0, 1.0);
  float d = length(pa - ba * h);
  float core = exp(-(d * d) / max(0.00004, width * width));
  float fade = smoothstep(0.0, 0.14, h) * smoothstep(1.04, 0.8, h);
  return core * (0.45 + 0.55 * fade);
}

void main() {
  vec2 uv = vUv - 0.5;
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 p = vec2(uv.x * aspect, uv.y);

  // Subtle volumetric ambient light behind crystal
  float radial = exp(-dot(p, p) * 4.2);
  vec3 col = uBase + uViolet * (radial * (0.14 + uRate * 0.04));

  float absorb = 1.0 - min(0.75, uBlockPulse * 0.8);
  float errorDim = 1.0 - min(0.65, uErrorPulse * 0.65);
  float beamGain = (0.35 + min(1.0, uRate * 0.45) * 0.65) * errorDim;

  // Left incoming beam -> enters prism entry face
  float inBeam = beamProfile(p, vec2(-0.62 * aspect, 0.02), vec2(-0.08, 0.0), 0.024);
  vec3 inColor = mix(vec3(0.92, 0.90, 1.0), uAmber, min(1.0, uBlockPulse * 1.4));
  col += inColor * inBeam * beamGain * 0.72;

  // Amber flare on entry face when slot guard blocks
  float entryDist = length(p - vec2(-0.14, 0.0));
  float amberFlare = exp(-entryDist * entryDist * 45.0) * uBlockPulse;
  col += uAmber * amberFlare * 0.95;

  // Rose dim halo on model error
  col = mix(col, col * 0.55 + uRose * 0.24 * radial, min(1.0, uErrorPulse));

  // Three outgoing dispersion lanes (cache top, small center, large bottom)
  float wavePos = fract(uTime * 1.35);
  float cacheWave = exp(-pow(p.x - mix(0.05, 0.55 * aspect, wavePos), 2.0) * 32.0) * uHitPulse;
  float bCache = beamProfile(p, vec2(0.06, 0.02), vec2(0.56 * aspect, 0.22), 0.018 + uCacheShare * 0.016);
  float bSmall = beamProfile(p, vec2(0.07, 0.0), vec2(0.56 * aspect, 0.0), 0.016 + uSmallShare * 0.014);
  float bLarge = beamProfile(p, vec2(0.06, -0.02), vec2(0.56 * aspect, -0.22), 0.016 + (uLargeShare + uLargePulse * 0.4) * 0.018);

  col += uTeal * (bCache * (0.28 + uCacheShare * 0.75) + bCache * cacheWave * 1.35) * absorb * errorDim;
  col += uViolet * bSmall * (0.24 + uSmallShare * 0.72) * absorb * errorDim;
  col += uIndigo * bLarge * (0.22 + (uLargeShare + uLargePulse * 0.65) * 0.8) * absorb * errorDim;

  gl_FragColor = vec4(col, 1.0);
}
`;

export const CRYSTAL_VERT = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec3 aBary;

uniform mat4 uProj;
uniform mat4 uModel;
uniform float uAssemble;

varying vec3 vNormal;
varying vec3 vViewDir;
varying vec3 vBary;
varying vec2 vScreenUv;

void main() {
  vec3 assembledPos = aPos + aNormal * (clamp(uAssemble, 0.0, 1.5) * 0.62);
  vec4 worldPos = uModel * vec4(assembledPos, 1.0);
  vNormal = normalize((uModel * vec4(aNormal, 0.0)).xyz);
  vViewDir = normalize(vec3(0.0, 0.0, 3.6) - worldPos.xyz);
  vBary = aBary;
  gl_Position = uProj * worldPos;
  vScreenUv = (gl_Position.xy / max(0.001, gl_Position.w)) * 0.5 + 0.5;
}
`;

export const CRYSTAL_FRAG = `
precision mediump float;

varying vec3 vNormal;
varying vec3 vViewDir;
varying vec3 vBary;
varying vec2 vScreenUv;

uniform sampler2D uEnvTex;
uniform sampler2D uSceneTex;
uniform float uUseRefractTex;
uniform float uDispersion;
uniform float uHitPulse;
uniform float uBlockPulse;
uniform float uErrorPulse;
uniform float uLargePulse;
uniform vec3 uTeal;
uniform vec3 uViolet;
uniform vec3 uAmber;
uniform vec3 uRose;

vec2 dirToEquirect(vec3 d) {
  float u = atan(d.z, d.x) * 0.1591549 + 0.5;
  float v = asin(clamp(d.y, -1.0, 1.0)) * 0.3183099 + 0.5;
  return vec2(u, v);
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(vViewDir);
  if (!gl_FrontFacing) N = -N;

  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 2.8);

  // Equirectangular environment reflection
  vec3 R = reflect(-V, N);
  vec3 envCol = texture2D(uEnvTex, dirToEquirect(R)).rgb;

  // Cheap two-pass chromatic refraction from background+beam FBO
  vec2 refractShift = N.xy * 0.085;
  vec3 sceneCol;
  if (uUseRefractTex > 0.5) {
    float rCh = texture2D(uSceneTex, clamp(vScreenUv + refractShift * (1.0 - uDispersion), 0.01, 0.99)).r;
    float gCh = texture2D(uSceneTex, clamp(vScreenUv + refractShift, 0.01, 0.99)).g;
    float bCh = texture2D(uSceneTex, clamp(vScreenUv + refractShift * (1.0 + uDispersion), 0.01, 0.99)).b;
    sceneCol = vec3(rCh, gCh, bCh);
  } else {
    sceneCol = envCol * 0.36;
  }

  // Soft internal luminescence + state highlights
  vec3 internalGlow = mix(uViolet * 0.22, uTeal * 0.45, clamp(uHitPulse, 0.0, 1.0));
  internalGlow += uAmber * clamp(uBlockPulse, 0.0, 1.0) * 0.42;
  internalGlow = mix(internalGlow, uRose * 0.32, clamp(uErrorPulse, 0.0, 1.0));
  internalGlow += uViolet * clamp(uLargePulse, 0.0, 1.0) * 0.22;

  // Clean crisp facet bevel edges via barycentric distance
  float minBary = min(vBary.x, min(vBary.y, vBary.z));
  float edgeGlow = 1.0 - smoothstep(0.0, 0.04, minBary);

  vec3 specDir = normalize(vec3(-0.45, 0.72, 0.55));
  float spec = pow(max(0.0, dot(R, specDir)), 44.0);

  vec3 col = mix(sceneCol * 0.92, envCol * 0.52, 0.26 + fresnel * 0.46);
  col += internalGlow * (0.32 + 0.52 * (1.0 - ndv));
  col += vec3(0.86, 0.90, 1.0) * (fresnel * 0.34 + spec * 0.48);
  col += mix(vec3(0.78, 0.84, 1.0), uTeal, 0.48) * edgeGlow * 0.42;

  float alpha = clamp(0.80 + fresnel * 0.18 + edgeGlow * 0.18, 0.0, 1.0);
  gl_FragColor = vec4(col, alpha);
}
`;
