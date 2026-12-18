import { parseCssColor } from "./auroraShader";

export type OrbQualityTier = "high" | "medium" | "low";

export interface OrbTelemetryState {
  requestRate: number;
  hitPulse: number;
  blockPulse: number;
  largePulse: number;
  targetX: number;
  targetY: number;
}

export interface OrbWebGlOptions {
  size: number;
  simRef: { current: OrbTelemetryState };
  onTierChange?: (tier: OrbQualityTier) => void;
  onContextLost: () => void;
}

export interface OrbWebGlHandle {
  pause: () => void;
  resume: () => void;
  resize: (newSize: number) => void;
  setQualityTier: (tier: OrbQualityTier) => void;
  getQualityTier: () => OrbQualityTier;
  destroy: () => void;
}

const MAX_POINTS = 24_000;
const TIER_COUNTS: Record<OrbQualityTier, number> = {
  high: 24_000,
  medium: 9_600,
  low: 3_200,
};

const ORB_VERT = `
precision mediump float;
attribute vec3 aPos;
attribute vec2 aMeta; // x = normalized latitude (0..1), y = deterministic seed

uniform float uTime;
uniform float uSpin;
uniform vec2 uTilt;
uniform float uRate;
uniform float uHitWave;
uniform float uBlockCrack;
uniform float uLargeSwell;
uniform float uPointScale;
uniform float uAspect;

varying float vLat;
varying float vDepth;
varying float vFresnel;
varying float vHit;
varying float vCrack;

void main() {
  float rateBreath = 1.0 + sin(uTime * (1.2 + uRate * 0.45) + aPos.y * 2.4) * (0.028 + min(0.04, uRate * 0.008));
  float swell = 1.0 + uLargeSwell * 0.13;

  // Teal cache ripple sweeps from south (-1) to north (+1)
  float waveCenter = 1.0 - (1.0 - uHitWave) * 2.2;
  float ripple = uHitWave > 0.01 ? exp(-pow((aPos.y - waveCenter) * 4.2, 2.0)) * uHitWave : 0.0;

  // Slot-guard amber fracture line across longitude + seed perturbation
  float fractureMask = step(0.72, aMeta.y) * smoothstep(0.32, 0.0, abs(aPos.x - 0.18 * sin(aPos.y * 5.0)));
  float crack = uBlockCrack * fractureMask;

  vec3 pos = aPos * (rateBreath * swell + ripple * 0.085 + crack * 0.045);

  float cy = cos(uSpin + uTilt.x);
  float sy = sin(uSpin + uTilt.x);
  float cx = cos(uTilt.y + 0.18);
  float sx = sin(uTilt.y + 0.18);

  // Rotate around Y then X
  float rx = pos.x * cy - pos.z * sy;
  float rz0 = pos.x * sy + pos.z * cy;
  float ry = pos.y * cx - rz0 * sx;
  float rz = pos.y * sx + rz0 * cx;

  vec3 norm = normalize(vec3(rx, ry, rz));
  vFresnel = pow(1.0 - clamp(abs(norm.z), 0.0, 1.0), 2.15);
  vDepth = clamp((rz + 1.1) * 0.46, 0.12, 1.0);
  vLat = aMeta.x;
  vHit = clamp(ripple * 1.35, 0.0, 1.0);
  vCrack = clamp(crack * 1.4, 0.0, 1.0);

  float persp = 2.55 / (2.55 - rz * 0.92);
  float radiusScale = 0.62;
  gl_Position = vec4((rx * radiusScale * persp) / uAspect, ry * radiusScale * persp, -rz * 0.25, 1.0);
  gl_PointSize = clamp((1.55 + vDepth * 1.7 + vFresnel * 1.2 + vHit * 1.4 + uLargeSwell * 0.5) * uPointScale, 1.2, 8.0);
}
`;

const ORB_FRAG = `
precision mediump float;
uniform vec3 uViolet;
uniform vec3 uMagenta;
uniform vec3 uTeal;
uniform vec3 uAmber;
uniform float uLargeSwell;

varying float vLat;
varying float vDepth;
varying float vFresnel;
varying float vHit;
varying float vCrack;

void main() {
  vec2 d = gl_PointCoord - vec2(0.5);
  float r = length(d);
  if (r > 0.5) discard;

  float softCircle = smoothstep(0.5, 0.08, r);

  // Iridescent violet -> magenta -> teal palette shift plus Fresnel rim sheen
  vec3 base = vLat < 0.5
    ? mix(uViolet, uMagenta, vLat * 2.0)
    : mix(uMagenta, uTeal, (vLat - 0.5) * 2.0);
  vec3 col = mix(base, mix(uTeal, vec3(0.95, 0.93, 1.0), 0.32), vFresnel * 0.65);

  col = mix(col, uViolet * 1.25, clamp(uLargeSwell * 0.45, 0.0, 0.55));
  col = mix(col, uTeal * 1.25, vHit);
  col = mix(col, uAmber * 1.35, vCrack);

  // Soft depth attenuation on rear hemisphere + Fresnel edge bloom
  float alpha = softCircle * (0.18 + vDepth * 0.68 + vFresnel * 0.28 + vHit * 0.3 + vCrack * 0.35);
  gl_FragColor = vec4(col * clamp(alpha, 0.0, 1.0), clamp(alpha, 0.0, 1.0));
}
`;

const HALO_VERT = `
attribute vec2 aQuad;
varying vec2 vUv;
void main() {
  vUv = aQuad * 0.5 + 0.5;
  gl_Position = vec4(aQuad, 0.0, 1.0);
}
`;

const HALO_FRAG = `
precision mediump float;
varying vec2 vUv;
uniform vec3 uViolet;
uniform vec3 uTeal;
uniform vec3 uAmber;
uniform float uHitWave;
uniform float uBlockCrack;
uniform float uLargeSwell;

void main() {
  float dist = length(vUv - vec2(0.5)) * 2.0;
  float glow = exp(-dist * dist * 3.1) * (0.28 + uLargeSwell * 0.14);
  float rim = smoothstep(0.84, 0.56, dist) * smoothstep(0.32, 0.62, dist) * 0.16;
  vec3 tint = mix(uViolet, uTeal, clamp(uHitWave * 0.85, 0.0, 1.0));
  tint = mix(tint, uAmber, clamp(uBlockCrack * 0.85, 0.0, 0.9));
  float a = clamp(glow + rim, 0.0, 0.62);
  gl_FragColor = vec4(tint * a, a);
}
`;

export function selectInitialOrbTier(): OrbQualityTier {
  if (typeof navigator === "undefined") return "medium";
  const cores = navigator.hardwareConcurrency ?? 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  const saveData =
    (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData ??
    false;
  if (saveData || cores <= 2 || mem < 2) return "low";
  if (cores >= 6 && mem >= 4) return "high";
  return "medium";
}

function buildPermutedSphereAttributes(count: number): Float32Array {
  const data = new Float32Array(count * 5);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  // 1597 is coprime to 24000 so low/medium prefixes evenly cover the full sphere
  for (let drawIdx = 0; drawIdx < count; drawIdx += 1) {
    const i = (drawIdx * 1597) % count;
    const y = 1 - (i / (count - 1)) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    const base = drawIdx * 5;
    data[base] = Math.cos(theta) * radius;
    data[base + 1] = y;
    data[base + 2] = Math.sin(theta) * radius;
    data[base + 3] = (y + 1) * 0.5;
    data[base + 4] = ((i * 9301 + 49297) % 233280) / 233280;
  }
  return data;
}

function compileProgram(
  gl: WebGLRenderingContext,
  vertSrc: string,
  fragSrc: string,
): { program: WebGLProgram; vert: WebGLShader; frag: WebGLShader } | null {
  const vert = gl.createShader(gl.VERTEX_SHADER);
  const frag = gl.createShader(gl.FRAGMENT_SHADER);
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    return null;
  }
  gl.shaderSource(vert, vertSrc);
  gl.compileShader(vert);
  if (!gl.getShaderParameter(vert, gl.COMPILE_STATUS)) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return null;
  }
  gl.shaderSource(frag, fragSrc);
  gl.compileShader(frag);
  if (!gl.getShaderParameter(frag, gl.COMPILE_STATUS)) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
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
  return { program, vert, frag };
}

export function createOrbWebGlShader(
  canvas: HTMLCanvasElement,
  options: OrbWebGlOptions,
): OrbWebGlHandle | null {
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: true,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
    });
  } catch {
    return null;
  }
  if (!gl || typeof gl.createShader !== "function") return null;

  const orbCompiled = compileProgram(gl, ORB_VERT, ORB_FRAG);
  const haloCompiled = compileProgram(gl, HALO_VERT, HALO_FRAG);
  if (!orbCompiled || !haloCompiled) {
    if (orbCompiled) {
      gl.deleteProgram(orbCompiled.program);
      gl.deleteShader(orbCompiled.vert);
      gl.deleteShader(orbCompiled.frag);
    }
    if (haloCompiled) {
      gl.deleteProgram(haloCompiled.program);
      gl.deleteShader(haloCompiled.vert);
      gl.deleteShader(haloCompiled.frag);
    }
    return null;
  }

  const sphereBuffer = gl.createBuffer();
  const sphereVertices = buildPermutedSphereAttributes(MAX_POINTS);
  gl.bindBuffer(gl.ARRAY_BUFFER, sphereBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, sphereVertices, gl.STATIC_DRAW);

  const quadBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW,
  );

  const orbLoc = {
    aPos: gl.getAttribLocation(orbCompiled.program, "aPos"),
    aMeta: gl.getAttribLocation(orbCompiled.program, "aMeta"),
    uTime: gl.getUniformLocation(orbCompiled.program, "uTime"),
    uSpin: gl.getUniformLocation(orbCompiled.program, "uSpin"),
    uTilt: gl.getUniformLocation(orbCompiled.program, "uTilt"),
    uRate: gl.getUniformLocation(orbCompiled.program, "uRate"),
    uHitWave: gl.getUniformLocation(orbCompiled.program, "uHitWave"),
    uBlockCrack: gl.getUniformLocation(orbCompiled.program, "uBlockCrack"),
    uLargeSwell: gl.getUniformLocation(orbCompiled.program, "uLargeSwell"),
    uPointScale: gl.getUniformLocation(orbCompiled.program, "uPointScale"),
    uAspect: gl.getUniformLocation(orbCompiled.program, "uAspect"),
    uViolet: gl.getUniformLocation(orbCompiled.program, "uViolet"),
    uMagenta: gl.getUniformLocation(orbCompiled.program, "uMagenta"),
    uTeal: gl.getUniformLocation(orbCompiled.program, "uTeal"),
    uAmber: gl.getUniformLocation(orbCompiled.program, "uAmber"),
  };

  const haloLoc = {
    aQuad: gl.getAttribLocation(haloCompiled.program, "aQuad"),
    uViolet: gl.getUniformLocation(haloCompiled.program, "uViolet"),
    uTeal: gl.getUniformLocation(haloCompiled.program, "uTeal"),
    uAmber: gl.getUniformLocation(haloCompiled.program, "uAmber"),
    uHitWave: gl.getUniformLocation(haloCompiled.program, "uHitWave"),
    uBlockCrack: gl.getUniformLocation(haloCompiled.program, "uBlockCrack"),
    uLargeSwell: gl.getUniformLocation(haloCompiled.program, "uLargeSwell"),
  };

  let currentSize = options.size;
  let currentDpr = Math.min(2, window.devicePixelRatio || 1);
  const updateViewport = (newSize: number) => {
    if (!gl) return;
    currentSize = newSize;
    currentDpr = Math.min(2, window.devicePixelRatio || 1);
    const px = Math.max(1, Math.round(currentSize * currentDpr));
    canvas.width = px;
    canvas.height = px;
    gl.viewport(0, 0, px, px);
  };
  updateViewport(options.size);

  let tier: OrbQualityTier = selectInitialOrbTier();
  options.onTierChange?.(tier);

  const spring = {
    spin: 0,
    rate: 0,
    rateVel: 0,
    hitWave: 0,
    hitVel: 0,
    blockCrack: 0,
    blockVel: 0,
    largeSwell: 0,
    largeVel: 0,
    tiltX: 0,
    tiltY: 0,
    velX: 0,
    velY: 0,
    pointComp: Math.sqrt(MAX_POINTS / TIER_COUNTS[tier]) * 0.56,
  };

  const springStep = (
    val: number,
    vel: number,
    target: number,
    k: number,
    c: number,
    dt: number,
  ) => {
    const accel = (target - val) * k - vel * c;
    const nextVel = vel + accel * dt;
    return [val + nextVel * dt, nextVel] as const;
  };

  const setTier = (nextTier: OrbQualityTier) => {
    if (tier === nextTier) return;
    tier = nextTier;
    options.onTierChange?.(tier);
  };

  const readColors = () => {
    const style = window.getComputedStyle(document.documentElement);
    return {
      violet: parseCssColor(style.getPropertyValue("--color-accent-violet"), [0.486, 0.361, 1.0]),
      magenta: parseCssColor(style.getPropertyValue("--color-accent-magenta"), [0.757, 0.361, 1.0]),
      teal: parseCssColor(style.getPropertyValue("--color-accent-teal"), [0.176, 0.831, 0.749]),
      amber: parseCssColor(style.getPropertyValue("--color-accent-amber"), [0.984, 0.749, 0.141]),
    };
  };

  let cachedColors = readColors();
  let colorSyncUntil = 0;
  let lastColorSample = 0;
  let themeObserver: MutationObserver | null = null;
  if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
    themeObserver = new MutationObserver(() => {
      cachedColors = readColors();
      colorSyncUntil = performance.now() + 850;
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-appearance", "data-mood"],
    });
  }

  let slowFrames = 0;
  let calmFrames = 0;
  let paused = false;
  let destroyed = false;
  let rafId = 0;
  let lastTime = performance.now();
  let accumTime = 0;

  const drawFrame = (dt: number) => {
    if (!gl || destroyed) return;
    const sim = options.simRef.current;

    // Spring-damp every orb driver and signal
    [spring.rate, spring.rateVel] = springStep(
      spring.rate,
      spring.rateVel,
      Math.min(5, sim.requestRate),
      35,
      10,
      dt,
    );
    [spring.hitWave, spring.hitVel] = springStep(
      spring.hitWave,
      spring.hitVel,
      sim.hitPulse,
      90,
      13,
      dt,
    );
    [spring.blockCrack, spring.blockVel] = springStep(
      spring.blockCrack,
      spring.blockVel,
      sim.blockPulse,
      160,
      16,
      dt,
    );
    [spring.largeSwell, spring.largeVel] = springStep(
      spring.largeSwell,
      spring.largeVel,
      sim.largePulse,
      70,
      12,
      dt,
    );
    [spring.tiltX, spring.velX] = springStep(spring.tiltX, spring.velX, sim.targetX, 110, 15, dt);
    [spring.tiltY, spring.velY] = springStep(spring.tiltY, spring.velY, sim.targetY, 110, 15, dt);

    sim.hitPulse = Math.max(0, sim.hitPulse - dt * 1.15);
    sim.blockPulse = Math.max(0, sim.blockPulse - dt * 2.2);
    sim.largePulse = Math.max(0, sim.largePulse - dt * 0.9);

    accumTime += dt;
    spring.spin += dt * (0.2 + spring.rate * 0.14);

    // Smoothly compensate point size across quality tier transitions with zero visible jump
    const targetComp = Math.sqrt(MAX_POINTS / TIER_COUNTS[tier]) * 0.56;
    spring.pointComp += (targetComp - spring.pointComp) * Math.min(1, dt * 8);

    const nowMs = performance.now();
    if (nowMs <= colorSyncUntil && nowMs - lastColorSample >= 80) {
      cachedColors = readColors();
      lastColorSample = nowMs;
    }
    const colors = cachedColors;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // 1. Halo / soft Fresnel bloom under-pass
    gl.useProgram(haloCompiled.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.enableVertexAttribArray(haloLoc.aQuad);
    gl.vertexAttribPointer(haloLoc.aQuad, 2, gl.FLOAT, false, 0, 0);
    gl.uniform3f(haloLoc.uViolet, colors.violet[0], colors.violet[1], colors.violet[2]);
    gl.uniform3f(haloLoc.uTeal, colors.teal[0], colors.teal[1], colors.teal[2]);
    gl.uniform3f(haloLoc.uAmber, colors.amber[0], colors.amber[1], colors.amber[2]);
    gl.uniform1f(haloLoc.uHitWave, Math.max(0, spring.hitWave));
    gl.uniform1f(haloLoc.uBlockCrack, Math.max(0, spring.blockCrack));
    gl.uniform1f(haloLoc.uLargeSwell, Math.max(0, spring.largeSwell));
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 2. Iridescent displaced sphere points pass
    gl.useProgram(orbCompiled.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, sphereBuffer);
    const stride = 5 * 4;
    gl.enableVertexAttribArray(orbLoc.aPos);
    gl.vertexAttribPointer(orbLoc.aPos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(orbLoc.aMeta);
    gl.vertexAttribPointer(orbLoc.aMeta, 2, gl.FLOAT, false, stride, 3 * 4);

    gl.uniform1f(orbLoc.uTime, accumTime);
    gl.uniform1f(orbLoc.uSpin, spring.spin);
    gl.uniform2f(orbLoc.uTilt, spring.tiltX, spring.tiltY);
    gl.uniform1f(orbLoc.uRate, spring.rate);
    gl.uniform1f(orbLoc.uHitWave, Math.max(0, spring.hitWave));
    gl.uniform1f(orbLoc.uBlockCrack, Math.max(0, spring.blockCrack));
    gl.uniform1f(orbLoc.uLargeSwell, Math.max(0, spring.largeSwell));
    gl.uniform1f(orbLoc.uPointScale, spring.pointComp * currentDpr * (currentSize / 188));
    gl.uniform1f(orbLoc.uAspect, 1);
    gl.uniform3f(orbLoc.uViolet, colors.violet[0], colors.violet[1], colors.violet[2]);
    gl.uniform3f(orbLoc.uMagenta, colors.magenta[0], colors.magenta[1], colors.magenta[2]);
    gl.uniform3f(orbLoc.uTeal, colors.teal[0], colors.teal[1], colors.teal[2]);
    gl.uniform3f(orbLoc.uAmber, colors.amber[0], colors.amber[1], colors.amber[2]);

    gl.drawArrays(gl.POINTS, 0, TIER_COUNTS[tier]);
  };

  let lastDrawMs = performance.now();

  const loop = (now: number) => {
    if (destroyed || paused) {
      rafId = 0;
      return;
    }
    const sim = options.simRef.current;
    const isActiveMotion =
      sim.requestRate > 0.05 ||
      sim.hitPulse > 0.02 ||
      sim.blockPulse > 0.02 ||
      sim.largePulse > 0.02 ||
      Math.abs(sim.targetX - spring.tiltX) > 0.005 ||
      Math.abs(sim.targetY - spring.tiltY) > 0.005;

    const minIntervalMs = isActiveMotion ? 0 : 120;
    if (now - lastDrawMs < minIntervalMs) {
      rafId = window.requestAnimationFrame(loop);
      return;
    }
    lastDrawMs = now;

    const rawDeltaMs = now - lastTime;
    const dt = Math.min(0.05, Math.max(0.001, rawDeltaMs / 1000));
    lastTime = now;

    // Auto-adapt quality tier only under active 60 fps load so intentional idle pacing never downgrades
    if (isActiveMotion && rawDeltaMs > 24) {
      slowFrames += 1;
      calmFrames = 0;
      if (slowFrames >= 30) {
        slowFrames = 0;
        if (tier === "high") setTier("medium");
        else if (tier === "medium") setTier("low");
      }
    } else if (isActiveMotion && rawDeltaMs < 18) {
      calmFrames += 1;
      slowFrames = 0;
      if (calmFrames >= 240) {
        calmFrames = 0;
        if (tier === "low") setTier("medium");
        else if (tier === "medium") setTier("high");
      }
    }

    drawFrame(dt);
    rafId = window.requestAnimationFrame(loop);
  };

  const handleContextLost = (ev: Event) => {
    ev.preventDefault();
    paused = true;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    options.onContextLost();
  };
  canvas.addEventListener("webglcontextlost", handleContextLost);

  drawFrame(0.016);
  rafId = window.requestAnimationFrame(loop);

  return {
    pause: () => {
      paused = true;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
    resume: () => {
      if (!paused || destroyed) return;
      paused = false;
      lastTime = performance.now();
      if (!rafId) {
        rafId = window.requestAnimationFrame(loop);
      }
    },
    resize: updateViewport,
    setQualityTier: setTier,
    getQualityTier: () => tier,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      themeObserver?.disconnect();
      themeObserver = null;
      if (gl) {
        gl.deleteBuffer(sphereBuffer);
        gl.deleteBuffer(quadBuffer);
        gl.deleteProgram(orbCompiled.program);
        gl.deleteShader(orbCompiled.vert);
        gl.deleteShader(orbCompiled.frag);
        gl.deleteProgram(haloCompiled.program);
        gl.deleteShader(haloCompiled.vert);
        gl.deleteShader(haloCompiled.frag);
      }
    },
  };
}
