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

interface CompiledProgram {
  program: WebGLProgram;
  vs: WebGLShader;
  fs: WebGLShader;
}

interface PointMesh {
  tier: OrbQualityTier;
  count: number;
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
}

interface RenderTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  width: number;
  height: number;
}

function compileProgram(
  gl: WebGL2RenderingContext,
  vsSrc: string,
  fsSrc: string,
): CompiledProgram | null {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!vs || !fs || !program) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    if (program) gl.deleteProgram(program);
    return null;
  }
  gl.shaderSource(vs, vsSrc);
  gl.compileShader(vs);
  gl.shaderSource(fs, fsSrc);
  gl.compileShader(fs);
  if (
    !gl.getShaderParameter(vs, gl.COMPILE_STATUS) ||
    !gl.getShaderParameter(fs, gl.COMPILE_STATUS)
  ) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.deleteProgram(program);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.deleteProgram(program);
    return null;
  }
  return { program, vs, fs };
}

function createPointMesh(
  gl: WebGL2RenderingContext,
  tier: OrbQualityTier,
  program: WebGLProgram,
): PointMesh | null {
  const count = ORB_TIER_POINT_COUNTS[tier];
  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  if (!vao || !vbo) {
    if (vao) gl.deleteVertexArray(vao);
    if (vbo) gl.deleteBuffer(vbo);
    return null;
  }
  const data = buildFibonacciLattice(count);
  const stride = ORB_FLOATS_PER_POINT * 4;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);

  const locPos = gl.getAttribLocation(program, "aPos");
  const locSeed = gl.getAttribLocation(program, "aSeed");
  const locJitter = gl.getAttribLocation(program, "aSizeJitter");
  if (locPos >= 0) {
    gl.enableVertexAttribArray(locPos);
    gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, stride, 0);
  }
  if (locSeed >= 0) {
    gl.enableVertexAttribArray(locSeed);
    gl.vertexAttribPointer(locSeed, 1, gl.FLOAT, false, stride, 12);
  }
  if (locJitter >= 0) {
    gl.enableVertexAttribArray(locJitter);
    gl.vertexAttribPointer(locJitter, 1, gl.FLOAT, false, stride, 16);
  }
  gl.bindVertexArray(null);
  return { tier, count, vao, vbo };
}

function createRenderTarget(gl: WebGL2RenderingContext, w: number, h: number): RenderTarget | null {
  const width = Math.max(2, Math.round(w));
  const height = Math.max(2, Math.round(h));
  const tex = gl.createTexture();
  const fbo = gl.createFramebuffer();
  if (!tex || !fbo) {
    if (tex) gl.deleteTexture(tex);
    if (fbo) gl.deleteFramebuffer(fbo);
    return null;
  }
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return { fbo, tex, width, height };
}

function disposeMesh(gl: WebGL2RenderingContext, m: PointMesh | null): void {
  if (!m) return;
  gl.deleteBuffer(m.vbo);
  gl.deleteVertexArray(m.vao);
}

function disposeTarget(gl: WebGL2RenderingContext, t: RenderTarget | null): void {
  if (!t) return;
  gl.deleteTexture(t.tex);
  gl.deleteFramebuffer(t.fbo);
}

function drawMeshPoints(
  gl: WebGL2RenderingContext,
  mesh: PointMesh,
  passWeight: number,
  uLoc: Record<string, WebGLUniformLocation | null>,
  cameraZ: number,
): void {
  const gain = Math.min(1.45, Math.max(0.55, Math.sqrt(12_000 / mesh.count)));
  gl.bindVertexArray(mesh.vao);
  gl.uniform1f(uLoc.uDensityGain, gain);
  gl.uniform1f(uLoc.uCameraZ, cameraZ);
  // Outer skin
  gl.uniform1f(uLoc.uLayerRadius, 1.0);
  gl.uniform1f(uLoc.uPassAlpha, passWeight);
  gl.drawArrays(gl.POINTS, 0, mesh.count);
  // Faint inner sphere at radius 0.82 (25% of points) for depth
  gl.uniform1f(uLoc.uLayerRadius, 0.82);
  gl.uniform1f(uLoc.uPassAlpha, passWeight * 0.34);
  gl.drawArrays(gl.POINTS, 0, Math.max(1, Math.floor(mesh.count * 0.25)));
  gl.bindVertexArray(null);
}

export function createOrbWebGl2Pipeline(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  initialTier: OrbQualityTier = "high",
): OrbWebGl2Pipeline | null {
  const orbProg = compileProgram(gl, ORB_VERT_GLSL3, ORB_FRAG_GLSL3);
  const blurProg = compileProgram(gl, BLOOM_QUAD_VERT_GLSL3, BLOOM_BLUR_FRAG_GLSL3);
  const compProg = compileProgram(gl, BLOOM_QUAD_VERT_GLSL3, BLOOM_COMPOSITE_FRAG_GLSL3);
  const quadVao = gl.createVertexArray();
  if (!orbProg || !blurProg || !compProg || !quadVao) {
    for (const c of [orbProg, blurProg, compProg]) {
      if (c) {
        gl.deleteShader(c.vs);
        gl.deleteShader(c.fs);
        gl.deleteProgram(c.program);
      }
    }
    if (quadVao) gl.deleteVertexArray(quadVao);
    return null;
  }

  let curW = Math.max(2, Math.round(width));
  let curH = Math.max(2, Math.round(height));
  let activeMesh = createPointMesh(gl, initialTier, orbProg.program);
  if (!activeMesh) {
    gl.deleteVertexArray(quadVao);
    for (const c of [orbProg, blurProg, compProg]) {
      gl.deleteShader(c.vs);
      gl.deleteShader(c.fs);
      gl.deleteProgram(c.program);
    }
    return null;
  }
  let fadingMesh: PointMesh | null = null;
  let fadeStartMs = -1;

  let sharpTarget: RenderTarget | null = createRenderTarget(gl, curW, curH);
  let bloomA: RenderTarget | null = createRenderTarget(gl, curW * 0.5, curH * 0.5);
  let bloomB: RenderTarget | null = createRenderTarget(gl, curW * 0.5, curH * 0.5);

  const uNames = [
    "uTime",
    "uBreathPhase",
    "uBreathRate",
    "uNoiseScale",
    "uNoiseSpeed",
    "uWobble",
    "uSwell",
    "uCrack",
    "uErrorDim",
    "uShimmer",
    "uLayerRadius",
    "uPassAlpha",
    "uPointSize",
    "uDprScale",
    "uTanHalfFov",
    "uAspect",
    "uCameraZ",
    "uRippleSpeed",
    "uRippleWidth",
    "uRippleLife",
    "uRimStrength",
    "uHitBias",
    "uDensityGain",
    "uRotation",
    "uLightDir",
    "uViolet",
    "uMagenta",
    "uTeal",
    "uIndigo",
    "uAmber",
    "uRippleOriginTime[0]",
    "uRippleOriginTime[1]",
    "uRippleOriginTime[2]",
    "uRippleOriginTime[3]",
    "uRippleMeta[0]",
    "uRippleMeta[1]",
    "uRippleMeta[2]",
    "uRippleMeta[3]",
  ];
  const uLoc: Record<string, WebGLUniformLocation | null> = {};
  for (const name of uNames) uLoc[name] = gl.getUniformLocation(orbProg.program, name);
  const blurSourceLoc = gl.getUniformLocation(blurProg.program, "uSource");
  const blurDirLoc = gl.getUniformLocation(blurProg.program, "uTexelDir");
  const compSharpLoc = gl.getUniformLocation(compProg.program, "uSharp");
  const compBloomLoc = gl.getUniformLocation(compProg.program, "uBloomTex");
  const compStrengthLoc = gl.getUniformLocation(compProg.program, "uBloom");

  const uploadUniforms = (u: OrbFrameUniforms) => {
    gl.useProgram(orbProg.program);
    gl.uniform1f(uLoc.uTime, u.timeSec);
    gl.uniform1f(uLoc.uBreathPhase, u.breathPhase);
    gl.uniform1f(uLoc.uBreathRate, u.breathRate);
    gl.uniform1f(uLoc.uNoiseScale, u.noiseScale);
    gl.uniform1f(uLoc.uNoiseSpeed, u.noiseSpeed);
    gl.uniform1f(uLoc.uWobble, u.wobble);
    gl.uniform1f(uLoc.uSwell, u.swell);
    gl.uniform1f(uLoc.uCrack, u.crack);
    gl.uniform1f(uLoc.uErrorDim, u.errorDim);
    gl.uniform1f(uLoc.uShimmer, u.shimmer);
    gl.uniform1f(uLoc.uPointSize, u.pointSize);
    gl.uniform1f(uLoc.uDprScale, u.dprScale);
    gl.uniform1f(uLoc.uTanHalfFov, 0.45);
    gl.uniform1f(uLoc.uAspect, curW / Math.max(1, curH));
    gl.uniform1f(uLoc.uRippleSpeed, u.rippleSpeed);
    gl.uniform1f(uLoc.uRippleWidth, u.rippleWidth);
    gl.uniform1f(uLoc.uRippleLife, u.rippleLife);
    gl.uniform1f(uLoc.uRimStrength, u.rimStrength);
    gl.uniform1f(uLoc.uHitBias, u.hitBias);
    gl.uniformMatrix3fv(uLoc.uRotation, false, u.rotationMat3);
    gl.uniform3f(uLoc.uLightDir, u.lightDir[0], u.lightDir[1], u.lightDir[2]);
    gl.uniform3f(uLoc.uViolet, u.palette.violet[0], u.palette.violet[1], u.palette.violet[2]);
    gl.uniform3f(uLoc.uMagenta, u.palette.magenta[0], u.palette.magenta[1], u.palette.magenta[2]);
    gl.uniform3f(uLoc.uTeal, u.palette.teal[0], u.palette.teal[1], u.palette.teal[2]);
    gl.uniform3f(uLoc.uIndigo, u.palette.indigo[0], u.palette.indigo[1], u.palette.indigo[2]);
    gl.uniform3f(uLoc.uAmber, u.palette.amber[0], u.palette.amber[1], u.palette.amber[2]);
    for (let i = 0; i < 4; i += 1) {
      const r = u.ripples[i];
      gl.uniform4f(
        uLoc[`uRippleOriginTime[${String(i)}]`],
        r.origin[0],
        r.origin[1],
        r.origin[2],
        r.startTime,
      );
      gl.uniform4f(uLoc[`uRippleMeta[${String(i)}]`], r.strength, r.colorIndex, 0, 0);
    }
  };

  return {
    draw: (u: OrbFrameUniforms) => {
      const t0 = typeof performance !== "undefined" ? performance.now() : 0;
      const useBloom =
        activeMesh !== null &&
        activeMesh.tier !== "low" &&
        u.bloom > 0.01 &&
        sharpTarget &&
        bloomA &&
        bloomB;

      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, useBloom && sharpTarget ? sharpTarget.fbo : null);
      gl.viewport(0, 0, curW, curH);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      uploadUniforms(u);
      let mainWeight = 1.0;
      if (fadingMesh && activeMesh) {
        const now = typeof performance !== "undefined" ? performance.now() : 0;
        if (fadeStartMs < 0) fadeStartMs = now;
        const p = Math.max(0, Math.min(1, (now - fadeStartMs) / 300));
        if (p >= 1) {
          disposeMesh(gl, fadingMesh);
          fadingMesh = null;
          fadeStartMs = -1;
        } else {
          mainWeight = p;
          drawMeshPoints(gl, fadingMesh, 1 - p, uLoc, 2.85);
        }
      }
      if (activeMesh) drawMeshPoints(gl, activeMesh, mainWeight, uLoc, 2.85);

      if (useBloom && sharpTarget && bloomA && bloomB) {
        gl.disable(gl.BLEND);
        gl.bindVertexArray(quadVao);
        gl.useProgram(blurProg.program);
        // Horizontal 9-tap blur sharp -> bloomB
        gl.bindFramebuffer(gl.FRAMEBUFFER, bloomB.fbo);
        gl.viewport(0, 0, bloomB.width, bloomB.height);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sharpTarget.tex);
        gl.uniform1i(blurSourceLoc, 0);
        gl.uniform2f(blurDirLoc, 1 / Math.max(1, bloomB.width), 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        // Vertical 9-tap blur bloomB -> bloomA
        gl.bindFramebuffer(gl.FRAMEBUFFER, bloomA.fbo);
        gl.bindTexture(gl.TEXTURE_2D, bloomB.tex);
        gl.uniform2f(blurDirLoc, 0, 1 / Math.max(1, bloomA.height));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        // Additive tone-mapped composite onto transparent backbuffer
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, curW, curH);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(compProg.program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sharpTarget.tex);
        gl.uniform1i(compSharpLoc, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, bloomA.tex);
        gl.uniform1i(compBloomLoc, 1);
        gl.uniform1f(compStrengthLoc, u.bloom);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
      }

      return typeof performance !== "undefined" ? Math.max(0, performance.now() - t0) : 0;
    },
    resize: (width: number, height: number) => {
      const nextW = Math.max(2, Math.round(width));
      const nextH = Math.max(2, Math.round(height));
      if (nextW === curW && nextH === curH) return;
      curW = nextW;
      curH = nextH;
      disposeTarget(gl, sharpTarget);
      disposeTarget(gl, bloomA);
      disposeTarget(gl, bloomB);
      sharpTarget = createRenderTarget(gl, curW, curH);
      bloomA = createRenderTarget(gl, curW * 0.5, curH * 0.5);
      bloomB = createRenderTarget(gl, curW * 0.5, curH * 0.5);
    },
    setQualityTier: (tier: OrbQualityTier) => {
      if (!activeMesh || activeMesh.tier === tier) return;
      const nextMesh = createPointMesh(gl, tier, orbProg.program);
      if (!nextMesh) return;
      disposeMesh(gl, fadingMesh);
      fadingMesh = activeMesh;
      activeMesh = nextMesh;
      fadeStartMs = typeof performance !== "undefined" ? performance.now() : 0;
    },
    getQualityTier: () => activeMesh?.tier ?? initialTier,
    destroy: () => {
      disposeMesh(gl, activeMesh);
      disposeMesh(gl, fadingMesh);
      activeMesh = null;
      fadingMesh = null;
      disposeTarget(gl, sharpTarget);
      disposeTarget(gl, bloomA);
      disposeTarget(gl, bloomB);
      sharpTarget = null;
      bloomA = null;
      bloomB = null;
      gl.deleteVertexArray(quadVao);
      for (const c of [orbProg, blurProg, compProg]) {
        gl.deleteShader(c.vs);
        gl.deleteShader(c.fs);
        gl.deleteProgram(c.program);
      }
    },
  };
}
