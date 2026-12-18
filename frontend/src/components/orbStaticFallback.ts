import { buildFibonacciLattice } from "../lib/orbMath";
import type { OrbPaletteUniforms } from "./orbRenderer";

function mixByte(a: number, b: number, t: number): number {
  return Math.round((a + (b - a) * t) * 255);
}

/** Minimal cached Canvas 2D snapshot fallback when WebGL2 is unavailable (e.g., jsdom or context loss). */
export function drawStaticOrb2DFallback(
  canvas: HTMLCanvasElement,
  sizePx: number,
  palette: OrbPaletteUniforms,
  hitBias: number,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  canvas.width = sizePx;
  canvas.height = sizePx;
  ctx.clearRect(0, 0, sizePx, sizePx);

  const cx = sizePx * 0.5;
  const cy = sizePx * 0.5;
  const rSphere = sizePx * 0.36;
  const grad = ctx.createRadialGradient(cx, cy, rSphere * 0.12, cx, cy, sizePx * 0.49);
  grad.addColorStop(
    0,
    `rgba(${mixByte(palette.violet[0], palette.teal[0], hitBias)}, ${mixByte(palette.violet[1], palette.teal[1], hitBias)}, ${mixByte(palette.violet[2], palette.teal[2], hitBias)}, 0.24)`,
  );
  grad.addColorStop(
    0.58,
    `rgba(${Math.round(palette.magenta[0] * 255)}, ${Math.round(palette.magenta[1] * 255)}, ${Math.round(palette.magenta[2] * 255)}, 0.12)`,
  );
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, sizePx, sizePx);

  const pts = buildFibonacciLattice(1800);
  for (let i = 0; i < 1800; i += 1) {
    const b = i * 5;
    const x = pts[b];
    const y = pts[b + 1];
    const z = pts[b + 2];
    const depth = (z + 1) * 0.5;
    const persp = 2.6 / (2.6 - z * 0.85);
    const sx = cx + x * rSphere * persp;
    const sy = cy + y * rSphere * persp;
    const rim = Math.pow(1 - Math.abs(z), 2.0);
    const mixT = Math.min(1, depth * 0.55 + rim * 0.45 + hitBias);
    const r = mixByte(palette.violet[0], mixT > 0.6 ? palette.teal[0] : palette.magenta[0], mixT);
    const g = mixByte(palette.violet[1], mixT > 0.6 ? palette.teal[1] : palette.magenta[1], mixT);
    const bl = mixByte(palette.violet[2], mixT > 0.6 ? palette.teal[2] : palette.magenta[2], mixT);
    const dot = 1.1 + depth * 1.15;
    ctx.fillStyle = `rgba(${r}, ${g}, ${bl}, ${(0.18 + depth * 0.45 + rim * 0.3).toFixed(3)})`;
    ctx.fillRect(sx - dot * 0.5, sy - dot * 0.5, dot, dot);
  }
}
