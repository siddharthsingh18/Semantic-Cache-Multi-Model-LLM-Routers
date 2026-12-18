/** WebGL2 (`#version 300 es`) shaders for GatewayOrb point sphere & 9-tap separable bloom. */

export const ORB_VERT_GLSL3 = `#version 300 es
precision highp float;

in vec3 aPos;
in float aSeed;
in float aSizeJitter;

uniform float uTime;
uniform float uBreathPhase;
uniform float uBreathRate;
uniform float uNoiseScale;
uniform float uNoiseSpeed;
uniform float uWobble;
uniform float uSwell;
uniform float uCrack;
uniform float uShimmer;
uniform float uLayerRadius;
uniform float uPassAlpha;
uniform float uPointSize;
uniform float uDprScale;
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uCameraZ;
uniform float uRippleSpeed;
uniform float uRippleWidth;
uniform float uRippleLife;
uniform mat3 uRotation;
uniform vec4 uRippleOriginTime[4]; // xyz = unit origin, w = startTime (< 0 inactive)
uniform vec4 uRippleMeta[4];       // x = strength, y = colorIdx (0=teal,1=amber,2=violet), z = reserved, w = reserved

out float vFresnel;
out float vDepth;
out float vNoise;
out float vCrack;
out float vPassAlpha;
out vec4 vRipple;
out vec3 vWorldNormal;

vec3 mod289v3(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289v4(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute4(vec4 x) { return mod289v4(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt4(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise3(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289v3(i);
  vec4 p = permute4(permute4(permute4(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt4(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float fbm3(vec3 p) {
  float sum = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 3; i++) {
    sum += amp * snoise3(p);
    p = p * 2.04 + vec3(7.1, 3.7, 11.3);
    amp *= 0.5;
  }
  return sum;
}

void main() {
  float swirlTime = uTime * mix(1.0, 0.65, uSwell);
  vec3 flow = vec3(swirlTime * uNoiseSpeed, -swirlTime * uNoiseSpeed * 0.65, swirlTime * uNoiseSpeed * 0.45);
  vec3 warp = vec3(
    fbm3(aPos * (uNoiseScale * 0.62) + flow * 0.7),
    fbm3(aPos * (uNoiseScale * 0.62) + vec3(5.2, 1.3, 2.8) - flow * 0.5),
    fbm3(aPos * (uNoiseScale * 0.62) + vec3(9.4, 4.1, 6.3))
  );
  float n = fbm3(aPos * uNoiseScale + flow + warp * 0.35);

  float breathWave = sin(uBreathPhase);
  float wobble = uWobble + 0.04 * breathWave;
  float d = n * wobble;
  float r = (1.0 + 0.035 * breathWave) * (1.0 + 0.06 * uSwell);

  vec4 rip = vec4(0.0);
  float ripDisp = 0.0;
  for (int i = 0; i < 4; i++) {
    float startT = uRippleOriginTime[i].w;
    if (startT >= 0.0 && uTime >= startT) {
      float age = uTime - startT;
      if (age < uRippleLife) {
        float angle = acos(clamp(dot(normalize(aPos), normalize(uRippleOriginTime[i].xyz)), -1.0, 1.0));
        float wavefront = age * uRippleSpeed;
        float diff = (angle - wavefront) / max(0.02, uRippleWidth);
        float ring = exp(-(diff * diff)) * uRippleMeta[i].x * (1.0 - smoothstep(0.0, 1.0, age / max(0.1, uRippleLife)));
        ripDisp += ring * 0.06;
        float cIdx = uRippleMeta[i].y;
        if (cIdx < 0.5) rip.x += ring;
        else if (cIdx < 1.5) rip.y += ring;
        else rip.z += ring;
      }
    }
  }
  rip.w = uShimmer * (0.45 + 0.55 * sin(uTime * 8.0 + aSeed * 19.0));

  float crack = 0.0;
  if (uCrack > 0.001) {
    float ridge = 1.0 - abs(snoise3(aPos * 14.0 + vec3(aSeed * 29.0)));
    crack = smoothstep(0.92, 1.0, ridge) * uCrack;
  }

  vec3 localPos = aPos * ((r + d + ripDisp + crack * 0.03) * uLayerRadius);
  vec3 worldPos = uRotation * localPos;
  vec3 worldNormal = normalize(worldPos);
  vec4 mvPosition = vec4(worldPos.x, worldPos.y, worldPos.z - uCameraZ, 1.0);
  vec3 viewDir = normalize(-mvPosition.xyz);

  float depthNorm = clamp((worldPos.z + 1.0) * 0.5, 0.0, 1.0);
  float depthFade = mix(0.32, 1.0, depthNorm);

  vFresnel = pow(clamp(1.0 - abs(dot(worldNormal, viewDir)), 0.0, 1.0), 2.2);
  vDepth = depthNorm;
  vNoise = n;
  vCrack = crack;
  vPassAlpha = uPassAlpha;
  vRipple = rip;
  vWorldNormal = worldNormal;

  float negZ = max(0.4, -mvPosition.z);
  gl_Position = vec4(
    mvPosition.x / (uTanHalfFov * uAspect),
    mvPosition.y / uTanHalfFov,
    -mvPosition.z * 0.1 - 0.3,
    negZ
  );
  gl_PointSize = clamp(
    uPointSize * (0.6 + aSizeJitter) * uDprScale * (2.65 / negZ) * depthFade,
    1.0,
    6.0
  );
}
`;


export const ORB_FRAG_GLSL3 = `#version 300 es
precision highp float;

in float vFresnel;
in float vDepth;
in float vNoise;
in float vCrack;
in float vPassAlpha;
in vec4 vRipple;
in vec3 vWorldNormal;

uniform float uTime;
uniform float uHitBias;
uniform float uSwell;
uniform float uErrorDim;
uniform float uRimStrength;
uniform float uDensityGain;
uniform vec3 uLightDir;
uniform vec3 uViolet;
uniform vec3 uMagenta;
uniform vec3 uTeal;
uniform vec3 uIndigo;
uniform vec3 uAmber;

out vec4 fragColor;

vec3 cosinePalette(float t) {
  vec3 a = vec3(0.55, 0.44, 0.72);
  vec3 b = vec3(0.32, 0.34, 0.28);
  vec3 c = vec3(1.0, 1.0, 1.0);
  vec3 d = vec3(0.76, 0.24, 0.45);
  return a + b * cos(6.28318 * (c * t + d));
}

vec3 sampleThemePalette(float t) {
  float s = fract(t) * 4.0;
  if (s < 1.0) return mix(uViolet, uMagenta, s);
  if (s < 2.0) return mix(uMagenta, uTeal, s - 1.0);
  if (s < 3.0) return mix(uTeal, uIndigo, s - 2.0);
  return mix(uIndigo, uViolet, s - 3.0);
}

void main() {
  float dist = length(gl_PointCoord - vec2(0.5));
  float alpha = smoothstep(0.5, 0.0, dist);
  alpha *= alpha;
  if (alpha <= 0.002) discard;

  float ripEnergy = vRipple.x + vRipple.y + vRipple.z;
  float t = fract(vNoise * 0.6 + vFresnel * 0.8 + uTime * 0.02 + ripEnergy * 0.3 + uHitBias * 0.25);

  vec3 themeCol = sampleThemePalette(t);
  vec3 thinFilm = cosinePalette(t + 0.14);
  vec3 baseCol = mix(themeCol, thinFilm, 0.28);

  // High saturation concentrated toward the rim; deeper translucent liquid core
  float luma = dot(baseCol, vec3(0.299, 0.587, 0.114));
  vec3 mutedCore = mix(vec3(luma * 0.48), baseCol * 0.68, 0.42);
  vec3 col = mix(mutedCore, baseCol * 1.12, smoothstep(0.08, 0.85, vFresnel));

  // Cool teal/blue highlight streak from moving light direction
  vec3 lDir = normalize(uLightDir);
  float spec = pow(max(0.0, dot(normalize(vWorldNormal), lDir)), 10.0);
  col += mix(uTeal, vec3(0.68, 0.88, 1.0), 0.42) * spec * (0.28 + 0.45 * vFresnel);
  col = mix(col, mix(uMagenta, uTeal, 0.45) * 1.25, clamp(vFresnel * uRimStrength * 0.38, 0.0, 0.72));

  // Hit-rate teal bias (capped at 25%) & event reaction channels
  col = mix(col, uTeal * 1.05, clamp(uHitBias, 0.0, 0.25) * 0.55);
  col += uTeal * vRipple.x * 1.15;
  col += uAmber * (vCrack * 1.35 + vRipple.y * 0.95);
  col += uViolet * vRipple.z * 0.95;
  col += mix(uTeal, uMagenta, 0.5) * vRipple.w * 0.55;
  col = mix(col, uIndigo * 1.1, clamp(uSwell * 0.42, 0.0, 0.42));
  col = mix(col, vec3(0.92, 0.32, 0.46), clamp(uErrorDim, 0.0, 0.55));
  col *= 1.0 - clamp(uErrorDim, 0.0, 0.4) * 0.45;

  // Soft filmic shoulder + calibrated per-point gain prevents clipped pure-white additive blowouts
  col = col / (vec3(1.0) + col * 0.65);
  float ptAlpha = alpha * vPassAlpha * uDensityGain * (0.045 + 0.105 * vDepth + 0.135 * vFresnel * uRimStrength + (ripEnergy + vCrack) * 0.11);
  ptAlpha = clamp(ptAlpha, 0.0, 0.78);
  fragColor = vec4(col * ptAlpha, ptAlpha);
}
`;

export const BLOOM_QUAD_VERT_GLSL3 = `#version 300 es
precision highp float;

const vec2 QUAD_VERTS[4] = vec2[4](
  vec2(-1.0, -1.0),
  vec2(1.0, -1.0),
  vec2(-1.0, 1.0),
  vec2(1.0, 1.0)
);

out vec2 vUv;

void main() {
  vec2 pos = QUAD_VERTS[gl_VertexID];
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

export const BLOOM_BLUR_FRAG_GLSL3 = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexelDir;

out vec4 fragColor;

void main() {
  const float w0 = 0.2270270;
  const float w1 = 0.1945946;
  const float w2 = 0.1216216;
  const float w3 = 0.0540540;
  const float w4 = 0.0162162;

  vec4 sum = texture(uSource, vUv) * w0;
  sum += (texture(uSource, vUv + uTexelDir * 1.0) + texture(uSource, vUv - uTexelDir * 1.0)) * w1;
  sum += (texture(uSource, vUv + uTexelDir * 2.0) + texture(uSource, vUv - uTexelDir * 2.0)) * w2;
  sum += (texture(uSource, vUv + uTexelDir * 3.0) + texture(uSource, vUv - uTexelDir * 3.0)) * w3;
  sum += (texture(uSource, vUv + uTexelDir * 4.0) + texture(uSource, vUv - uTexelDir * 4.0)) * w4;
  fragColor = sum;
}
`;

export const BLOOM_COMPOSITE_FRAG_GLSL3 = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uSharp;
uniform sampler2D uBloomTex;
uniform float uBloom;

out vec4 fragColor;

void main() {
  vec4 sharp = texture(uSharp, vUv);
  vec4 glow = texture(uBloomTex, vUv) * uBloom;
  vec3 rgb = sharp.rgb + glow.rgb;
  // Soft highlight compression keeps additive overlap luminous without pure-white clipping
  rgb = rgb / (vec3(1.0) + rgb * 0.42);
  float alpha = clamp(max(sharp.a, glow.a * 0.92), 0.0, 1.0);
  fragColor = vec4(rgb, alpha);
}
`;
