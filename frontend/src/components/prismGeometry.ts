export interface PrismGeometryData {
  /** Interleaved vertices: pos(3) + normal(3) + barycentric(3) = 9 floats per vertex */
  vertices: Float32Array;
  vertexCount: number;
  /** Generated equirectangular gradient environment reflection texture RGBA bytes (128 x 64) */
  envWidth: number;
  envHeight: number;
  envPixels: Uint8Array;
}

type Vec3 = [number, number, number];

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

/**
 * Generates an original asymmetric faceted crystal lens geometry:
 * 6-sided crown & pavilion planes joined by an angular bevel waist so light
 * refracts into crisp directional dispersion without resembling any existing mark.
 */
export function buildCrystalPrismGeometry(): PrismGeometryData {
  const sides = 6;
  const topApex: Vec3 = [0, 1.12, 0.04];
  const botApex: Vec3 = [0, -1.12, -0.04];

  const upperRing: Vec3[] = [];
  const lowerRing: Vec3[] = [];

  for (let i = 0; i < sides; i += 1) {
    const angle = (i / sides) * Math.PI * 2 + 0.18;
    // Slight asymmetry gives each crystal facet distinct refraction angles
    const rx = i % 2 === 0 ? 0.68 : 0.56;
    const rz = i % 2 === 0 ? 0.54 : 0.64;
    upperRing.push([Math.cos(angle) * rx, 0.34, Math.sin(angle) * rz]);
    const lowerAngle = angle + 0.12;
    lowerRing.push([Math.cos(lowerAngle) * (rx * 0.94), -0.34, Math.sin(lowerAngle) * (rz * 0.94)]);
  }

  const tris: [Vec3, Vec3, Vec3][] = [];
  for (let i = 0; i < sides; i += 1) {
    const next = (i + 1) % sides;
    // Upper crown facets
    tris.push([topApex, upperRing[i], upperRing[next]]);
    // Waist bevel quad split into two optical facets
    tris.push([upperRing[i], lowerRing[i], lowerRing[next]]);
    tris.push([upperRing[i], lowerRing[next], upperRing[next]]);
    // Lower pavilion facets
    tris.push([lowerRing[next], lowerRing[i], botApex]);
  }

  const floatsPerVertex = 9;
  const vertices = new Float32Array(tris.length * 3 * floatsPerVertex);
  let ptr = 0;
  const bCoords: [Vec3, Vec3, Vec3] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];

  for (const [a, b, c] of tris) {
    const ab = sub(b, a);
    const ac = sub(c, a);
    let n = normalize(cross(ab, ac));
    // Ensure outward-facing normal
    const centroid: Vec3 = [
      (a[0] + b[0] + c[0]) / 3,
      (a[1] + b[1] + c[1]) / 3,
      (a[2] + b[2] + c[2]) / 3,
    ];
    if (n[0] * centroid[0] + n[1] * centroid[1] + n[2] * centroid[2] < 0) {
      n = [-n[0], -n[1], -n[2]];
    }

    const triVerts = [a, b, c];
    for (let k = 0; k < 3; k += 1) {
      const p = triVerts[k];
      const bary = bCoords[k];
      vertices[ptr++] = p[0];
      vertices[ptr++] = p[1];
      vertices[ptr++] = p[2];
      vertices[ptr++] = n[0];
      vertices[ptr++] = n[1];
      vertices[ptr++] = n[2];
      vertices[ptr++] = bary[0];
      vertices[ptr++] = bary[1];
      vertices[ptr++] = bary[2];
    }
  }

  const envWidth = 128;
  const envHeight = 64;
  const envPixels = buildEnvGradientTexture(envWidth, envHeight);

  return {
    vertices,
    vertexCount: tris.length * 3,
    envWidth,
    envHeight,
    envPixels,
  };
}

function buildEnvGradientTexture(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const v = y / (height - 1);
    for (let x = 0; x < width; x += 1) {
      const u = x / (width - 1);
      // Midnight gradient base + top-left soft studio key light + teal horizon ribbon + violet rim
      const keySpot = Math.exp(-Math.pow((u - 0.32) * 3.8, 2) - Math.pow((v - 0.22) * 4.5, 2));
      const tealBand = Math.exp(-Math.pow((v - 0.54) * 5.2, 2)) * (0.45 + 0.55 * Math.cos(u * Math.PI * 2));
      const violetBand = Math.exp(-Math.pow((v - 0.35) * 3.2, 2));
      const r = Math.min(255, Math.round(14 + violetBand * 88 + tealBand * 22 + keySpot * 210));
      const g = Math.min(255, Math.round(10 + violetBand * 52 + tealBand * 165 + keySpot * 215));
      const b = Math.min(255, Math.round(32 + violetBand * 190 + tealBand * 155 + keySpot * 235));
      const idx = (y * width + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  return data;
}
