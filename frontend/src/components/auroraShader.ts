export type AuroraTierTheme = "default" | "cache" | "small" | "large";

export type RgbVec3 = readonly [number, number, number];

export interface AuroraPalette {
  base: RgbVec3;
  primary: RgbVec3;
  secondary: RgbVec3;
  thread: RgbVec3;
}

export const AURORA_TIER_PALETTES: Record<AuroraTierTheme, AuroraPalette> = {
  default: {
    base: [0.035, 0.024, 0.071], // #090612 midnight base
    primary: [0.486, 0.227, 0.929], // #7c3aed violet ribbon
    secondary: [0.851, 0.275, 0.937], // #d946ef magenta ribbon
    thread: [0.176, 0.831, 0.749], // #2dd4bf teal thread
  },
  cache: {
    base: [0.027, 0.039, 0.075], // #070a13 deep teal-midnight
    primary: [0.176, 0.831, 0.749], // #2dd4bf teal hit ribbon
    secondary: [0.22, 0.741, 0.973], // #38bdf8 cool cyan ribbon
    thread: [0.369, 0.918, 0.831], // #5eead4 bright cache thread
  },
  small: {
    base: [0.031, 0.031, 0.086], // #080816 deep indigo-midnight
    primary: [0.388, 0.4, 0.945], // #6366f1 small-tier indigo ribbon
    secondary: [0.545, 0.361, 0.965], // #8b5cf6 soft violet ribbon
    thread: [0.176, 0.831, 0.749], // #2dd4bf subtle teal thread
  },
  large: {
    base: [0.055, 0.02, 0.082], // #0e0515 deep plum-midnight
    primary: [0.753, 0.149, 0.827], // #c026d3 large-tier magenta ribbon
    secondary: [0.486, 0.227, 0.929], // #7c3aed violet ribbon
    thread: [0.369, 0.918, 0.831], // #5eead4 subtle teal thread
  },
};

export function isAuroraTierTheme(value: string | undefined | null): value is AuroraTierTheme {
  return value === "default" || value === "cache" || value === "small" || value === "large";
}

export function parseCssColorToRgb01(value: string, fallback: RgbVec3): RgbVec3 {
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      const r = Number.parseInt(hex[0] + hex[0], 16) / 255;
      const g = Number.parseInt(hex[1] + hex[1], 16) / 255;
      const b = Number.parseInt(hex[2] + hex[2], 16) / 255;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return [r, g, b];
      }
    }
    if (hex.length === 6) {
      const r = Number.parseInt(hex.slice(0, 2), 16) / 255;
      const g = Number.parseInt(hex.slice(2, 4), 16) / 255;
      const b = Number.parseInt(hex.slice(4, 6), 16) / 255;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return [r, g, b];
      }
    }
  }
  const rgbMatch = /rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/i.exec(trimmed);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]) / 255;
    const g = Number(rgbMatch[2]) / 255;
    const b = Number(rgbMatch[3]) / 255;
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [
        Math.min(1, Math.max(0, r)),
        Math.min(1, Math.max(0, g)),
        Math.min(1, Math.max(0, b)),
      ];
    }
  }
  const srgbMatch = /color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i.exec(trimmed);
  if (srgbMatch) {
    const r = Number(srgbMatch[1]);
    const g = Number(srgbMatch[2]);
    const b = Number(srgbMatch[3]);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [
        Math.min(1, Math.max(0, r)),
        Math.min(1, Math.max(0, g)),
        Math.min(1, Math.max(0, b)),
      ];
    }
  }
  return fallback;
}

/**
 * Resolves the active aurora uniform palette from:
 * 1. Explicit `customPalette` prop override (if provided)
 * 2. Tier theme preset (`tierTheme` prop or `data-tier-theme` / `data-tier` on `:root`)
 * 3. CSS custom properties (`--aurora-uniform-*`) when defined on `:root`
 */
export function resolveAuroraPalette(
  tierTheme: AuroraTierTheme = "default",
  customPalette?: Partial<AuroraPalette>,
): AuroraPalette {
  const preset = AURORA_TIER_PALETTES[tierTheme];

  let cssBase = preset.base;
  let cssPrimary = preset.primary;
  let cssSecondary = preset.secondary;
  let cssThread = preset.thread;

  if (typeof window !== "undefined" && typeof getComputedStyle === "function") {
    const hasExplicitTierAttr =
      document.documentElement.hasAttribute("data-tier-theme") ||
      document.documentElement.hasAttribute("data-tier");

    if (tierTheme === "default" && !hasExplicitTierAttr) {
      const style = getComputedStyle(document.documentElement);
      const rawBase = style.getPropertyValue("--aurora-uniform-base");
      const rawPrimary = style.getPropertyValue("--aurora-uniform-primary");
      const rawSecondary = style.getPropertyValue("--aurora-uniform-secondary");
      const rawThread = style.getPropertyValue("--aurora-uniform-thread");
      if (rawBase) cssBase = parseCssColorToRgb01(rawBase, preset.base);
      if (rawPrimary) cssPrimary = parseCssColorToRgb01(rawPrimary, preset.primary);
      if (rawSecondary) cssSecondary = parseCssColorToRgb01(rawSecondary, preset.secondary);
      if (rawThread) cssThread = parseCssColorToRgb01(rawThread, preset.thread);
    } else {
      const inlineStyle = document.documentElement.style;
      const rawBase = inlineStyle.getPropertyValue("--aurora-uniform-base");
      const rawPrimary = inlineStyle.getPropertyValue("--aurora-uniform-primary");
      const rawSecondary = inlineStyle.getPropertyValue("--aurora-uniform-secondary");
      const rawThread = inlineStyle.getPropertyValue("--aurora-uniform-thread");
      if (rawBase) cssBase = parseCssColorToRgb01(rawBase, preset.base);
      if (rawPrimary) cssPrimary = parseCssColorToRgb01(rawPrimary, preset.primary);
      if (rawSecondary) cssSecondary = parseCssColorToRgb01(rawSecondary, preset.secondary);
      if (rawThread) cssThread = parseCssColorToRgb01(rawThread, preset.thread);
    }
  }

  return {
    base: customPalette?.base ?? cssBase,
    primary: customPalette?.primary ?? cssPrimary,
    secondary: customPalette?.secondary ?? cssSecondary,
    thread: customPalette?.thread ?? cssThread,
  };
}

export const AURORA_VERTEX_SHADER = `
attribute vec2 a_position;
varying vec2 v_uv;

void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

export const AURORA_FRAGMENT_SHADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

varying vec2 v_uv;

uniform float u_time;
uniform vec2 u_resolution;
uniform vec3 u_baseColor;
uniform vec3 u_primaryColor;
uniform vec3 u_secondaryColor;
uniform vec3 u_threadColor;

vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
  const vec4 C = vec4(
    0.211324865405187,
    0.366025403784439,
    -0.577350269189626,
    0.024390243902439
  );
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float fbm2(vec2 p) {
  float value = 0.0;
  value += 0.62 * snoise(p);
  value += 0.38 * snoise(p * 2.03 + vec2(4.7, -2.3));
  return value * 0.5 + 0.5;
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);
  vec2 centered = (v_uv - 0.5) * vec2(min(aspect, 1.8), 1.0);

  // Slow domain-warped fbm coordinates
  float t = u_time * 0.045;
  vec2 flow = vec2(
    snoise(centered * 1.15 + vec2(t * 0.7, -t * 0.4)),
    snoise(centered * 1.05 + vec2(-t * 0.5, t * 0.6) + vec2(3.1, 7.4))
  );

  vec2 uv1 = centered * vec2(1.15, 1.65) + flow * 0.32 + vec2(t * 0.35, -t * 0.2);
  vec2 uv2 = centered * vec2(1.45, 1.25) - flow * 0.26 + vec2(-t * 0.25, t * 0.3);

  float violetRibbon = smoothstep(0.32, 0.88, fbm2(uv1));
  float magentaRibbon = smoothstep(0.36, 0.9, fbm2(uv2 + vec2(5.2, 1.7)));

  // Fine sinuous teal thread drifting gently through the obsidian field
  float threadField = snoise(centered * vec2(1.5, 2.1) + flow * 0.25 + vec2(0.0, t * 0.55));
  float tealThread =
    (1.0 - smoothstep(0.0, 0.18, abs(threadField - 0.08))) *
    (1.0 - smoothstep(-0.25, 0.78, centered.y));

  // Overhead ambient falloff (brighter near top edge, grounded at bottom)
  float topBias = smoothstep(-0.6, 0.55, centered.y);

  // Light-mode vs dark-mode ribbon synthesis driven smoothly from u_baseColor luminance
  float baseLuma = dot(u_baseColor, vec3(0.2126, 0.7152, 0.0722));
  float lightMix = smoothstep(0.32, 0.56, baseLuma);

  vec3 darkColor = u_baseColor;
  darkColor += u_primaryColor * violetRibbon * (0.20 + 0.07 * topBias);
  darkColor += u_secondaryColor * magentaRibbon * (0.16 + 0.05 * topBias);
  darkColor += u_threadColor * tealThread * 0.16;

  vec3 lightColor = mix(u_baseColor, u_primaryColor, violetRibbon * (0.30 + 0.08 * topBias));
  lightColor = mix(lightColor, u_secondaryColor, magentaRibbon * (0.26 + 0.06 * topBias));
  lightColor = mix(lightColor, u_threadColor, tealThread * 0.22);

  vec3 color = mix(darkColor, lightColor, lightMix);

  // Gentle vignette toward canvas base
  float dist = length((v_uv - 0.5) * vec2(1.08, 1.12));
  float vignette = 1.0 - smoothstep(0.22, 0.95, dist);
  color = mix(u_baseColor, color, mix(0.45, 1.0, vignette));

  // Subtle film grain to break banding on 8-bit displays
  float grain = (hash12(gl_FragCoord.xy + fract(u_time * 13.0) * 97.0) - 0.5) * 0.016;
  color = max(color + grain, 0.0);

  // Keep peak background luminance safe for >= 4.5:1 WCAG contrast in both dark and Dawn modes
  vec3 lin = color * (color * (color * 0.305306011 + 0.682171111) + 0.012522878);
  float linLuma = dot(lin, vec3(0.2126, 0.7152, 0.0722));
  if (lightMix < 0.5 && linLuma > 0.055) {
    color *= pow(0.055 / linLuma, 1.0 / 2.2);
  } else if (lightMix >= 0.5 && linLuma < 0.74) {
    color = mix(color, vec3(0.99, 0.96, 0.94), 0.35);
  }
  color = clamp(color, 0.0, 1.0);

  gl_FragColor = vec4(color, 1.0);
}
`;

export interface AuroraWebGLHandles {
  program: WebGLProgram;
  buffer: WebGLBuffer;
  uniforms: {
    time: WebGLUniformLocation | null;
    resolution: WebGLUniformLocation | null;
    baseColor: WebGLUniformLocation | null;
    primaryColor: WebGLUniformLocation | null;
    secondaryColor: WebGLUniformLocation | null;
    threadColor: WebGLUniformLocation | null;
  };
  positionLocation: number;
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function createAuroraWebGL(gl: WebGLRenderingContext): AuroraWebGLHandles | null {
  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, AURORA_VERTEX_SHADER);
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, AURORA_FRAGMENT_SHADER);
  if (!vertexShader || !fragmentShader) {
    if (vertexShader) gl.deleteShader(vertexShader);
    if (fragmentShader) gl.deleteShader(fragmentShader);
    return null;
  }

  const program = gl.createProgram() as WebGLProgram | null;
  if (!program) {
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    return null;
  }

  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);

  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  const buffer = gl.createBuffer() as WebGLBuffer | null;
  if (!buffer) {
    gl.deleteProgram(program);
    return null;
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW,
  );

  const positionLocation = gl.getAttribLocation(program, "a_position");
  gl.useProgram(program);
  gl.enableVertexAttribArray(positionLocation);
  gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

  return {
    program,
    buffer,
    positionLocation,
    uniforms: {
      time: gl.getUniformLocation(program, "u_time"),
      resolution: gl.getUniformLocation(program, "u_resolution"),
      baseColor: gl.getUniformLocation(program, "u_baseColor"),
      primaryColor: gl.getUniformLocation(program, "u_primaryColor"),
      secondaryColor: gl.getUniformLocation(program, "u_secondaryColor"),
      threadColor: gl.getUniformLocation(program, "u_threadColor"),
    },
  };
}
