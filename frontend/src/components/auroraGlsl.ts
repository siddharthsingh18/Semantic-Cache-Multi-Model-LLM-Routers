export interface AuroraPaletteUniforms {
  base: [number, number, number];
  violet: [number, number, number];
  magenta: [number, number, number];
  teal: [number, number, number];
  vignette: [number, number, number];
}

export const AURORA_VERT_SRC = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

export const AURORA_FRAG_SRC = `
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

  float ribbonViolet = smoothstep(0.32, 0.88, blend);
  float ribbonMagenta = smoothstep(0.44, 0.94, nDetail) * smoothstep(0.72, -0.35, uv.x * 0.5);
  float ribbonTeal = smoothstep(0.48, 0.94, 1.0 - nLow * 0.85 + sin(uv.x * 2.1 + t) * 0.14) *
                     smoothstep(-0.6, 0.55, -uv.y + 0.15);

  vec3 col = uBase;
  col = mix(col, uViolet, ribbonViolet * 0.12);
  col = mix(col, uMagenta, ribbonMagenta * 0.04);
  col = mix(col, uTeal, ribbonTeal * 0.06);

  float dist = length((vUv - 0.5) * vec2(1.25, 1.1));
  float vignette = smoothstep(1.08, 0.18, dist);
  col = mix(uVignette, col, vignette);

  float grain = (hash21(gl_FragCoord.xy + vec2(fract(uTime) * 64.0, 11.0)) - 0.5) * 0.015;
  col = clamp(col + grain, 0.0, 1.0);

  gl_FragColor = vec4(col, 1.0);
}
`;

export interface CompiledAuroraPipeline {
  draw: (timeSec: number) => number;
  setPalette: (palette: AuroraPaletteUniforms) => void;
  setViewport: (width: number, height: number) => void;
  destroy: () => void;
}

function compileGlShader(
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

export function createAuroraGlPipeline(gl: WebGLRenderingContext): CompiledAuroraPipeline | null {
  const vert = compileGlShader(gl, gl.VERTEX_SHADER, AURORA_VERT_SRC);
  const frag = compileGlShader(gl, gl.FRAGMENT_SHADER, AURORA_FRAG_SRC);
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

  return {
    setPalette: (p) => {
      gl.useProgram(program);
      gl.uniform3f(uBase, p.base[0], p.base[1], p.base[2]);
      gl.uniform3f(uViolet, p.violet[0], p.violet[1], p.violet[2]);
      gl.uniform3f(uMagenta, p.magenta[0], p.magenta[1], p.magenta[2]);
      gl.uniform3f(uTeal, p.teal[0], p.teal[1], p.teal[2]);
      gl.uniform3f(uVignette, p.vignette[0], p.vignette[1], p.vignette[2]);
    },
    setViewport: (width, height) => {
      gl.viewport(0, 0, width, height);
      gl.useProgram(program);
      gl.uniform2f(uResolution, width, height);
    },
    draw: (timeSec) => {
      const t0 = performance.now();
      gl.useProgram(program);
      gl.uniform1f(uTime, timeSec);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      return performance.now() - t0;
    },
    destroy: () => {
      gl.deleteBuffer(quad);
      gl.deleteProgram(program);
      gl.deleteShader(vert);
      gl.deleteShader(frag);
    },
  };
}
