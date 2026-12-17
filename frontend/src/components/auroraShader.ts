export interface AuroraShaderHandle {
  pause: () => void;
  resume: () => void;
  refreshColors: () => void;
  setResolutionScale: (scale: number) => void;
  destroy: () => void;
  isLowPower: () => boolean;
}

export interface AuroraShaderOptions {
  onContextLost: () => void;
  onFrameMeasured?: (drawMs: number) => void;
}

const VERT_SRC = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision mediump float;
varying vec2 vUv;
uniform float uTime;
uniform vec2 uResolution;
uniform vec3 uBase;
uniform vec3 uViolet;
uniform vec3 uMagenta;
uniform vec3 uTeal;
uniform vec3 uVignette;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec2 aspect = vec2(uResolution.x / max(1.0, uResolution.y), 1.0);
  vec2 uv = (vUv - 0.5) * aspect;
  float t = uTime * 0.06;

  float nLow = valueNoise(uv * 1.4 + vec2(t, -t * 0.65));
  float nDetail = valueNoise(uv * 2.7 + vec2(-t * 0.55, t * 0.85) + nLow * 0.65);
  float blend = nLow * 0.62 + nDetail * 0.38;

  float ribbonViolet = smoothstep(0.24, 0.84, blend);
  float ribbonMagenta = smoothstep(0.36, 0.90, nDetail) * smoothstep(0.72, -0.35, uv.x * 0.5);
  float ribbonTeal = smoothstep(0.42, 0.92, 1.0 - nLow * 0.85 + sin(uv.x * 2.1 + t) * 0.14) *
                     smoothstep(-0.6, 0.55, -uv.y + 0.15);

  vec3 col = uBase;
  col = mix(col, uViolet, ribbonViolet * 0.18);
  col = mix(col, uMagenta, ribbonMagenta * 0.12);
  col = mix(col, uTeal, ribbonTeal * 0.08);

  float dist = length((vUv - 0.5) * vec2(1.25, 1.1));
  float vignette = smoothstep(1.08, 0.18, dist);
  col = mix(uVignette, col, vignette);

  float grain = (hash21(gl_FragCoord.xy + vec2(fract(uTime) * 64.0, 11.0)) - 0.5) * 0.015;
  col = clamp(col + grain, 0.0, 1.0);

  gl_FragColor = vec4(col, 1.0);
}
`;

export function parseCssColor(
  raw: string,
  fallback: [number, number, number],
): [number, number, number] {
  const value = raw.trim();
  if (value.startsWith("#")) {
    const hex = value.slice(1);
    const norm =
      hex.length === 3
        ? hex
            .split("")
            .map((ch) => ch + ch)
            .join("")
        : hex;
    if (norm.length === 6) {
      const r = Number.parseInt(norm.slice(0, 2), 16);
      const g = Number.parseInt(norm.slice(2, 4), 16);
      const b = Number.parseInt(norm.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return [r / 255, g / 255, b / 255];
      }
    }
  }
  const rgb = value.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgb) {
    return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255];
  }
  return fallback;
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

function readPaletteUniforms(): {
  base: [number, number, number];
  violet: [number, number, number];
  magenta: [number, number, number];
  teal: [number, number, number];
  vignette: [number, number, number];
} {
  const styles =
    typeof window !== "undefined" ? window.getComputedStyle(document.documentElement) : null;
  const base = parseCssColor(styles?.getPropertyValue("--color-bg-base") ?? "", [0.027, 0.02, 0.059]);
  return {
    base,
    violet: parseCssColor(
      styles?.getPropertyValue("--color-aurora-primary") ||
        styles?.getPropertyValue("--color-accent-violet") ||
        "",
      [0.23, 0.176, 0.48],
    ),
    magenta: parseCssColor(
      styles?.getPropertyValue("--color-aurora-secondary") ||
        styles?.getPropertyValue("--color-accent-magenta") ||
        "",
      [0.36, 0.145, 0.435],
    ),
    teal: parseCssColor(
      styles?.getPropertyValue("--color-aurora-tertiary") ||
        styles?.getPropertyValue("--color-accent-teal") ||
        "",
      [0.067, 0.306, 0.306],
    ),
    vignette: parseCssColor(styles?.getPropertyValue("--color-aurora-vignette") ?? "", base),
  };
}

interface NetworkInfoLike {
  saveData?: boolean;
}

interface BatteryLike {
  charging: boolean;
  level: number;
  addEventListener?: (name: string, fn: () => void) => void;
  removeEventListener?: (name: string, fn: () => void) => void;
}

export function detectSaveDataHint(): boolean {
  if (typeof navigator !== "undefined") {
    const conn = (navigator as Navigator & { connection?: NetworkInfoLike }).connection;
    if (conn?.saveData) return true;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    if (window.matchMedia("(prefers-reduced-data: reduce)").matches) return true;
  }
  return false;
}

export function createAuroraShader(
  canvas: HTMLCanvasElement,
  options: AuroraShaderOptions,
): AuroraShaderHandle | null {
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
      preserveDrawingBuffer: false,
    });
  } catch {
    return null;
  }
  if (!gl) return null;

  const vert = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    return null;
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return null;
  }
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return null;
  }

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW,
  );

  const aPosition = gl.getAttribLocation(program, "aPosition");
  gl.useProgram(program);
  gl.enableVertexAttribArray(aPosition);
  gl.vertexAttribPointer(aPosition, 2, gl.FLOAT, false, 0, 0);

  const uTime = gl.getUniformLocation(program, "uTime");
  const uResolution = gl.getUniformLocation(program, "uResolution");
  const uBase = gl.getUniformLocation(program, "uBase");
  const uViolet = gl.getUniformLocation(program, "uViolet");
  const uMagenta = gl.getUniformLocation(program, "uMagenta");
  const uTeal = gl.getUniformLocation(program, "uTeal");
  const uVignette = gl.getUniformLocation(program, "uVignette");

  const applyColors = () => {
    if (!gl) return;
    const p = readPaletteUniforms();
    gl.useProgram(program);
    gl.uniform3f(uBase, p.base[0], p.base[1], p.base[2]);
    gl.uniform3f(uViolet, p.violet[0], p.violet[1], p.violet[2]);
    gl.uniform3f(uMagenta, p.magenta[0], p.magenta[1], p.magenta[2]);
    gl.uniform3f(uTeal, p.teal[0], p.teal[1], p.teal[2]);
    gl.uniform3f(uVignette, p.vignette[0], p.vignette[1], p.vignette[2]);
  };

  applyColors();

  let resFactor = 0.5;
  // Render at configured display scale (default 50%) to keep fragment fill fast across mobile GPUs
  const resize = () => {
    if (!gl) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = dpr * resFactor;
    const width = Math.max(1, Math.floor((canvas.clientWidth || window.innerWidth) * scale));
    const height = Math.max(1, Math.floor((canvas.clientHeight || window.innerHeight) * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.useProgram(program);
    gl.uniform2f(uResolution, width, height);
  };

  resize();

  let lowPower = detectSaveDataHint();
  let batteryRef: BatteryLike | null = null;
  let destroyed = false;
  let paused = false;
  let rafId = 0;
  let lastDrawTime = -1000;
  const MIN_FRAME_MS = 1000 / 10; // Calm 10 fps atmospheric drift so Hero Lens leads

  const drawSingle = (nowMs: number) => {
    if (!gl || destroyed) return;
    const t0 = performance.now();
    gl.useProgram(program);
    gl.uniform1f(uTime, nowMs * 0.001);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    const drawMs = performance.now() - t0;
    options.onFrameMeasured?.(drawMs);
  };

  const loop = (nowMs: number) => {
    if (destroyed || paused || lowPower) {
      rafId = 0;
      return;
    }
    if (nowMs - lastDrawTime >= MIN_FRAME_MS) {
      lastDrawTime = nowMs;
      drawSingle(nowMs);
    }
    rafId = window.requestAnimationFrame(loop);
  };

  const scheduleLoop = () => {
    if (!destroyed && !paused && !lowPower && !rafId) {
      rafId = window.requestAnimationFrame(loop);
    }
  };

  // Draw one initial frame so first paint is never blank even under low-power mode
  drawSingle(0);

  const onBatteryChange = () => {
    if (!batteryRef) return;
    const batteryLow = !batteryRef.charging && batteryRef.level <= 0.2;
    lowPower = detectSaveDataHint() || batteryLow;
    if (!lowPower) scheduleLoop();
  };

  const navWithBattery = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> };
  if (typeof navWithBattery.getBattery === "function") {
    void navWithBattery
      .getBattery()
      .then((bat) => {
        if (destroyed) return;
        batteryRef = bat;
        onBatteryChange();
        bat.addEventListener?.("levelchange", onBatteryChange);
        bat.addEventListener?.("chargingchange", onBatteryChange);
      })
      .catch(() => undefined);
  }

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    paused = true;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    options.onContextLost();
  };
  canvas.addEventListener("webglcontextlost", handleContextLost);
  window.addEventListener("resize", resize);

  if (!lowPower) {
    scheduleLoop();
  }

  return {
    pause: () => {
      paused = true;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
    resume: () => {
      paused = false;
      scheduleLoop();
    },
    refreshColors: () => {
      applyColors();
      drawSingle(Math.max(0, lastDrawTime));
    },
    setResolutionScale: (scale: number) => {
      const clamped = Math.max(0.25, Math.min(0.6, scale));
      if (Math.abs(clamped - resFactor) > 0.02) {
        resFactor = clamped;
        resize();
        drawSingle(performance.now());
      }
    },
    isLowPower: () => lowPower,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      window.removeEventListener("resize", resize);
      batteryRef?.removeEventListener?.("levelchange", onBatteryChange);
      batteryRef?.removeEventListener?.("chargingchange", onBatteryChange);
      if (gl) {
        gl.deleteBuffer(quad);
        gl.deleteProgram(program);
        gl.deleteShader(vert);
        gl.deleteShader(frag);
      }
    },
  };
}
