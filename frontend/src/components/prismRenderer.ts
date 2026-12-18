import { buildCrystalPrismGeometry } from "./prismGeometry";
import { CRYSTAL_FRAG, CRYSTAL_VERT, SCENE_BEAM_FRAG, SCENE_QUAD_VERT } from "./prismGlsl";

export type PrismQualityTier = "high" | "medium" | "low";

export interface PrismPaletteUniforms {
  base: [number, number, number];
  teal: [number, number, number];
  violet: [number, number, number];
  indigo: [number, number, number];
  amber: [number, number, number];
  rose: [number, number, number];
}

export interface PrismFrameUniforms {
  timeSec: number;
  rotX: number;
  rotY: number;
  requestRate: number;
  cacheShare: number;
  smallShare: number;
  largeShare: number;
  hitPulse: number;
  blockPulse: number;
  errorPulse: number;
  largePulse: number;
  assemble?: number;
}

export interface PrismWebGlPipeline {
  draw: (uniforms: PrismFrameUniforms) => number;
  setViewport: (width: number, height: number) => void;
  setQualityTier: (tier: PrismQualityTier) => void;
  getQualityTier: () => PrismQualityTier;
  setPalette: (palette: PrismPaletteUniforms) => void;
  destroy: () => void;
}

export function selectInitialPrismTier(cap: PrismQualityTier = "high"): PrismQualityTier {
  const rank: Record<PrismQualityTier, number> = { low: 0, medium: 1, high: 2 };
  let detected: PrismQualityTier = "high";
  if (typeof navigator !== "undefined") {
    const cores = navigator.hardwareConcurrency || 4;
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData || cores <= 2 || mem <= 2) detected = "low";
    else if (cores <= 4 || mem <= 4) detected = "medium";
  }
  return rank[detected] <= rank[cap] ? detected : cap;
}

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function linkProgram(
  gl: WebGLRenderingContext,
  vertSrc: string,
  fragSrc: string,
): { program: WebGLProgram; vert: WebGLShader; frag: WebGLShader } | null {
  const vert = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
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
  return { program, vert, frag };
}

function writePerspective(
  out: Float32Array,
  fovyRad: number,
  aspect: number,
  near: number,
  far: number,
): void {
  const f = 1.0 / Math.tan(fovyRad * 0.5);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / Math.max(0.25, aspect);
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
}

function writeModelMatrix(out: Float32Array, rotX: number, rotY: number): void {
  const cx = Math.cos(rotX);
  const sx = Math.sin(rotX);
  const cy = Math.cos(rotY);
  const sy = Math.sin(rotY);

  // R_x(rotX) * R_y(rotY) with translation z = -3.4
  out[0] = cy;
  out[1] = sx * sy;
  out[2] = -cx * sy;
  out[3] = 0;

  out[4] = 0;
  out[5] = cx;
  out[6] = sx;
  out[7] = 0;

  out[8] = sy;
  out[9] = -sx * cy;
  out[10] = cx * cy;
  out[11] = 0;

  out[12] = 0;
  out[13] = 0;
  out[14] = -3.4;
  out[15] = 1;
}

export function createPrismWebGlPipeline(
  gl: WebGLRenderingContext,
  initialWidth: number,
  initialHeight: number,
  initialPalette: PrismPaletteUniforms,
  initialTier: PrismQualityTier = "high",
): PrismWebGlPipeline | null {
  const sceneProg = linkProgram(gl, SCENE_QUAD_VERT, SCENE_BEAM_FRAG);
  const crystalProg = linkProgram(gl, CRYSTAL_VERT, CRYSTAL_FRAG);
  if (!sceneProg || !crystalProg) {
    if (sceneProg) {
      gl.deleteProgram(sceneProg.program);
      gl.deleteShader(sceneProg.vert);
      gl.deleteShader(sceneProg.frag);
    }
    if (crystalProg) {
      gl.deleteProgram(crystalProg.program);
      gl.deleteShader(crystalProg.vert);
      gl.deleteShader(crystalProg.frag);
    }
    return null;
  }

  const geo = buildCrystalPrismGeometry();

  const quadBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW,
  );

  const crystalBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, crystalBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, geo.vertices, gl.STATIC_DRAW);

  const envTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, envTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    geo.envWidth,
    geo.envHeight,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    geo.envPixels,
  );

  // Offscreen FBO target for cheap 2-pass refraction of background + light beams
  const fboTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, fboTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const fbo = gl.createFramebuffer();

  let vpW = Math.max(2, initialWidth);
  let vpH = Math.max(2, initialHeight);
  let tier: PrismQualityTier = initialTier;
  let palette: PrismPaletteUniforms = initialPalette;
  let destroyed = false;

  const allocFbo = (w: number, h: number) => {
    const fw = Math.max(64, Math.floor(w * 0.5));
    const fh = Math.max(64, Math.floor(h * 0.5));
    gl.bindTexture(gl.TEXTURE_2D, fboTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, fw, fh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fboTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return [fw, fh] as const;
  };

  let [fboW, fboH] = allocFbo(vpW, vpH);

  const projMat = new Float32Array(16);
  const modelMat = new Float32Array(16);
  writePerspective(projMat, 0.72, vpW / vpH, 0.5, 16);

  // Cache attribute & uniform locations cleanly outside draw loop
  const sp = sceneProg.program;
  const sAttrPos = gl.getAttribLocation(sp, "aPos");
  const sLoc = {
    uTime: gl.getUniformLocation(sp, "uTime"),
    uResolution: gl.getUniformLocation(sp, "uResolution"),
    uRate: gl.getUniformLocation(sp, "uRate"),
    uCacheShare: gl.getUniformLocation(sp, "uCacheShare"),
    uSmallShare: gl.getUniformLocation(sp, "uSmallShare"),
    uLargeShare: gl.getUniformLocation(sp, "uLargeShare"),
    uHitPulse: gl.getUniformLocation(sp, "uHitPulse"),
    uBlockPulse: gl.getUniformLocation(sp, "uBlockPulse"),
    uErrorPulse: gl.getUniformLocation(sp, "uErrorPulse"),
    uLargePulse: gl.getUniformLocation(sp, "uLargePulse"),
    uBase: gl.getUniformLocation(sp, "uBase"),
    uTeal: gl.getUniformLocation(sp, "uTeal"),
    uViolet: gl.getUniformLocation(sp, "uViolet"),
    uIndigo: gl.getUniformLocation(sp, "uIndigo"),
    uAmber: gl.getUniformLocation(sp, "uAmber"),
    uRose: gl.getUniformLocation(sp, "uRose"),
  };

  const cp = crystalProg.program;
  const cAttrPos = gl.getAttribLocation(cp, "aPos");
  const cAttrNormal = gl.getAttribLocation(cp, "aNormal");
  const cAttrBary = gl.getAttribLocation(cp, "aBary");
  const cLoc = {
    uProj: gl.getUniformLocation(cp, "uProj"),
    uModel: gl.getUniformLocation(cp, "uModel"),
    uAssemble: gl.getUniformLocation(cp, "uAssemble"),
    uEnvTex: gl.getUniformLocation(cp, "uEnvTex"),
    uSceneTex: gl.getUniformLocation(cp, "uSceneTex"),
    uUseRefractTex: gl.getUniformLocation(cp, "uUseRefractTex"),
    uDispersion: gl.getUniformLocation(cp, "uDispersion"),
    uHitPulse: gl.getUniformLocation(cp, "uHitPulse"),
    uBlockPulse: gl.getUniformLocation(cp, "uBlockPulse"),
    uErrorPulse: gl.getUniformLocation(cp, "uErrorPulse"),
    uLargePulse: gl.getUniformLocation(cp, "uLargePulse"),
    uTeal: gl.getUniformLocation(cp, "uTeal"),
    uViolet: gl.getUniformLocation(cp, "uViolet"),
    uAmber: gl.getUniformLocation(cp, "uAmber"),
    uRose: gl.getUniformLocation(cp, "uRose"),
  };

  const bindScene = (w: number, h: number, u: PrismFrameUniforms) => {
    gl.useProgram(sp);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.enableVertexAttribArray(sAttrPos);
    gl.vertexAttribPointer(sAttrPos, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1f(sLoc.uTime, u.timeSec);
    gl.uniform2f(sLoc.uResolution, w, h);
    gl.uniform1f(sLoc.uRate, u.requestRate);
    gl.uniform1f(sLoc.uCacheShare, u.cacheShare);
    gl.uniform1f(sLoc.uSmallShare, u.smallShare);
    gl.uniform1f(sLoc.uLargeShare, u.largeShare);
    gl.uniform1f(sLoc.uHitPulse, u.hitPulse);
    gl.uniform1f(sLoc.uBlockPulse, u.blockPulse);
    gl.uniform1f(sLoc.uErrorPulse, u.errorPulse);
    gl.uniform1f(sLoc.uLargePulse, u.largePulse);
    gl.uniform3f(sLoc.uBase, palette.base[0], palette.base[1], palette.base[2]);
    gl.uniform3f(sLoc.uTeal, palette.teal[0], palette.teal[1], palette.teal[2]);
    gl.uniform3f(sLoc.uViolet, palette.violet[0], palette.violet[1], palette.violet[2]);
    gl.uniform3f(sLoc.uIndigo, palette.indigo[0], palette.indigo[1], palette.indigo[2]);
    gl.uniform3f(sLoc.uAmber, palette.amber[0], palette.amber[1], palette.amber[2]);
    gl.uniform3f(sLoc.uRose, palette.rose[0], palette.rose[1], palette.rose[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  };

  const stride = 9 * 4;

  return {
    setViewport: (w: number, h: number) => {
      if (destroyed) return;
      vpW = Math.max(2, w);
      vpH = Math.max(2, h);
      writePerspective(projMat, 0.72, vpW / vpH, 0.5, 16);
      [fboW, fboH] = allocFbo(vpW, vpH);
    },
    setQualityTier: (next: PrismQualityTier) => {
      tier = next;
    },
    getQualityTier: () => tier,
    setPalette: (next: PrismPaletteUniforms) => {
      palette = next;
    },
    draw: (u: PrismFrameUniforms) => {
      if (destroyed) return 0;
      const t0 = performance.now();
      const useFbo = tier !== "low" && fbo !== null;

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);

      // Pass 1 (high/medium): render scene beams into refraction FBO texture
      if (useFbo) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, fboW, fboH);
        bindScene(fboW, fboH, u);
      }

      // Pass 2: render scene beams + refractive crystal surface to screen
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, vpW, vpH);
      bindScene(vpW, vpH, u);

      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.clear(gl.DEPTH_BUFFER_BIT);

      gl.useProgram(cp);
      gl.bindBuffer(gl.ARRAY_BUFFER, crystalBuffer);
      gl.enableVertexAttribArray(cAttrPos);
      gl.vertexAttribPointer(cAttrPos, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(cAttrNormal);
      gl.vertexAttribPointer(cAttrNormal, 3, gl.FLOAT, false, stride, 12);
      gl.enableVertexAttribArray(cAttrBary);
      gl.vertexAttribPointer(cAttrBary, 3, gl.FLOAT, false, stride, 24);

      writeModelMatrix(modelMat, u.rotX, u.rotY);
      gl.uniformMatrix4fv(cLoc.uProj, false, projMat);
      gl.uniformMatrix4fv(cLoc.uModel, false, modelMat);
      gl.uniform1f(cLoc.uAssemble, u.assemble ?? 0);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, envTex);
      gl.uniform1i(cLoc.uEnvTex, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, fboTex);
      gl.uniform1i(cLoc.uSceneTex, 1);

      gl.uniform1f(cLoc.uUseRefractTex, useFbo ? 1 : 0);
      gl.uniform1f(cLoc.uDispersion, tier === "high" ? 0.16 : 0.0);
      gl.uniform1f(cLoc.uHitPulse, u.hitPulse);
      gl.uniform1f(cLoc.uBlockPulse, u.blockPulse);
      gl.uniform1f(cLoc.uErrorPulse, u.errorPulse);
      gl.uniform1f(cLoc.uLargePulse, u.largePulse);
      gl.uniform3f(cLoc.uTeal, palette.teal[0], palette.teal[1], palette.teal[2]);
      gl.uniform3f(cLoc.uViolet, palette.violet[0], palette.violet[1], palette.violet[2]);
      gl.uniform3f(cLoc.uAmber, palette.amber[0], palette.amber[1], palette.amber[2]);
      gl.uniform3f(cLoc.uRose, palette.rose[0], palette.rose[1], palette.rose[2]);

      gl.drawArrays(gl.TRIANGLES, 0, geo.vertexCount);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);

      return performance.now() - t0;
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      gl.deleteBuffer(quadBuffer);
      gl.deleteBuffer(crystalBuffer);
      gl.deleteTexture(envTex);
      gl.deleteTexture(fboTex);
      gl.deleteFramebuffer(fbo);
      gl.deleteProgram(sceneProg.program);
      gl.deleteShader(sceneProg.vert);
      gl.deleteShader(sceneProg.frag);
      gl.deleteProgram(crystalProg.program);
      gl.deleteShader(crystalProg.vert);
      gl.deleteShader(crystalProg.frag);
    },
  };
}
