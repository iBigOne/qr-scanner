/**
 * Synthetic photos of QR codes in poor condition, for testing the reader:
 * bent paper, steep angles, mirrored codes seen through the back of a sheet,
 * shadows, glare, faded print, lines across the code, a logo over the middle,
 * decoration right up to the code's edge, blur and grain. Deterministic, so a
 * failing test fails the same way every time.
 */

import QRCode from 'qrcode';
import { smooth, toGray, type Rgba } from '@/lib/reader/pixels';

type Pt = { x: number; y: number };

export type Scene = {
  width: number;
  height: number;
  /** Where module position (u, v), in modules from the code's top-left corner, lands in the image. */
  place: (u: number, v: number, dim: number) => Pt;
  /** Seen from the back of the paper: the code is mirrored left to right. */
  mirror?: boolean;
  /** Grey levels of the print and the paper (0-255). */
  ink?: number;
  paper?: number;
  /** Brightness multiplier at each pixel (shadows, uneven light). */
  light?: (x: number, y: number) => number;
  /** Faint straight lines (show-through, folds) at these x and y positions. */
  lines?: { x?: number[]; y?: number[]; width: number; shade: number };
  /** Glare: how far each pixel is washed out towards white, 0 to 1. */
  wash?: (x: number, y: number) => number;
  /** A round logo over the middle of the code: radius in modules, and its grey level. */
  logo?: { radius: number; shade: number };
  /** Decorative modules this many modules beyond the code's edge, instead of a clear margin. */
  clutter?: number;
  /** Out-of-focus blur radius in pixels. */
  blur?: number;
  /** Random grain amplitude. */
  noise?: number;
  /** Something over part of the photo (a finger, a sticker): this rectangle in image pixels, at this grey level. */
  cover?: { x: number; y: number; width: number; height: number; shade: number };
  /** Draw this module grid instead of a QR code made from the text (a Micro QR or rMQR code, say); `place` gets its width as `dim`. */
  code?: { width: number; height: number; dark: (u: number, v: number) => boolean };
};

export function qrMatrix(text: string, errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H' = 'M') {
  const { modules } = QRCode.create(text, { errorCorrectionLevel });
  return { dim: modules.size, dark: (u: number, v: number) => modules.get(v, u) === 1 };
}

/** Small deterministic random numbers (mulberry32). */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Finds the module position shown at image point (x, y), by Newton's method. */
function locate(scene: Scene, dim: number, x: number, y: number, guess: Pt): Pt | null {
  let { x: u, y: v } = guess;
  for (let i = 0; i < 12; i++) {
    const p = scene.place(u, v, dim);
    const ex = p.x - x;
    const ey = p.y - y;
    if (Math.abs(ex) < 1e-3 && Math.abs(ey) < 1e-3) return { x: u, y: v };
    const h = 1e-3;
    const pu = scene.place(u + h, v, dim);
    const pv = scene.place(u, v + h, dim);
    const a = (pu.x - p.x) / h;
    const b = (pv.x - p.x) / h;
    const c = (pu.y - p.y) / h;
    const d = (pv.y - p.y) / h;
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-9) return null;
    u -= (d * ex - b * ey) / det;
    v -= (-c * ex + a * ey) / det;
  }
  const p = scene.place(u, v, dim);
  return Math.hypot(p.x - x, p.y - y) < 0.05 ? { x: u, y: v } : null;
}

export function renderScene(text: string, errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H', scene: Scene, seed = 1): Rgba {
  const { dim, dark } = scene.code ? { dim: scene.code.width, dark: scene.code.dark } : qrMatrix(text, errorCorrectionLevel);
  const dimV = scene.code?.height ?? dim;
  const { width, height, ink = 20, paper = 235, noise = 0, clutter = 0, logo } = scene;
  const rand = random(seed);
  const data = new Uint8ClampedArray(width * height * 4);
  let guess: Pt = { x: dim / 2, y: dim / 2 };
  for (let y = 0; y < height; y++) {
    let rowGuess: Pt | null = null;
    for (let x = 0; x < width; x++) {
      // 2 × 2 samples per pixel, for soft edges like a real photo.
      let sum = 0;
      for (const [sx, sy] of [
        [0.25, 0.25],
        [0.75, 0.25],
        [0.25, 0.75],
        [0.75, 0.75],
      ]) {
        const m = locate(scene, dim, x + sx - 0.5, y + sy - 0.5, rowGuess ?? guess);
        let isDark = false;
        if (m) {
          rowGuess = m;
          const u = Math.floor(scene.mirror ? dim - m.x : m.x);
          const v = Math.floor(m.y);
          const inside = u >= 0 && v >= 0 && u < dim && v < dimV;
          isDark = inside ? dark(u, v) : u >= -clutter && v >= -clutter && u < dim + clutter && v < dimV + clutter && hash(u, v) < 0.45;
          if (logo && Math.hypot(m.x - dim / 2, m.y - dimV / 2) < logo.radius) {
            sum += logo.shade;
            continue;
          }
        }
        sum += isDark ? ink : paper;
      }
      if (x === 0 && rowGuess) guess = rowGuess;
      let value = sum / 4;
      const lines = scene.lines;
      if (lines) {
        const near = (list: number[] | undefined, at: number) => list?.some((l) => Math.abs(at - l) < lines.width / 2);
        if (near(lines.x, x) || near(lines.y, y)) value *= lines.shade;
      }
      const cover = scene.cover;
      if (cover && x >= cover.x && x < cover.x + cover.width && y >= cover.y && y < cover.y + cover.height) value = cover.shade;
      value *= scene.light ? scene.light(x, y) : 1;
      if (scene.wash) value += (255 - value) * scene.wash(x, y);
      value += noise * (rand() * 2 - 1);
      const i = (y * width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = value;
      data[i + 3] = 255;
    }
  }
  if (scene.blur) {
    const blurred = smooth(toGray({ data, width, height }), scene.blur);
    blurred.data.forEach((v, i) => (data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v));
  }
  return { data, width, height };
}

/** A fixed pseudo-random value in [0, 1) for each module position. */
function hash(u: number, v: number) {
  let h = Math.imul(u + 1000, 73856093) ^ Math.imul(v + 1000, 19349663);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Any placement, turned by `angle` radians about (cx, cy). */
export function turned(place: Scene['place'], angle: number, cx: number, cy: number): Scene['place'] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return (u, v, dim) => {
    const p = place(u, v, dim);
    return { x: cx + (p.x - cx) * cos - (p.y - cy) * sin, y: cy + (p.x - cx) * sin + (p.y - cy) * cos };
  };
}

/** A round patch of glare at (x, y), for `wash`. */
export function glare(x: number, y: number, radius: number, strength: number): NonNullable<Scene['wash']> {
  return (px, py) => strength * Math.exp(-((px - x) ** 2 + (py - y) ** 2) / radius ** 2);
}

/** A flat code: `size` pixels across, top-left corner at (x, y), turned by `angle` radians. */
export function flat(x: number, y: number, size: number, angle = 0): Scene['place'] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return (u, v, dim) => {
    const a = (u / dim) * size;
    const b = (v / dim) * size;
    return { x: x + a * cos - b * sin, y: y + a * sin + b * cos };
  };
}

/**
 * Paper bent around a curve: the middle of the code bulges by `bulge` pixels,
 * and the far side recedes (`shrink` = fraction lost at the right-hand edge).
 */
export function bent(x: number, y: number, size: number, bulge: number, shrink: number): Scene['place'] {
  return (u, v, dim) => {
    const s = u / dim;
    const t = v / dim;
    const scale = 1 - shrink * s;
    return {
      x: x + size * (s - (shrink * s * s) / 2),
      y: y + size * (0.5 + (t - 0.5) * scale) + bulge * Math.sin(Math.PI * s) * (1 - 0.6 * t),
    };
  };
}

/**
 * A label wrapped round a cylinder (a pipe, cable or bottle), seen side on:
 * `arc` radians of the label are visible, so modules get narrower towards the
 * left and right edges.
 */
export function wrapped(x: number, y: number, size: number, arc: number): Scene['place'] {
  const half = Math.sin(arc / 2);
  return (u, v, dim) => ({
    x: x + (size / 2) * (1 + Math.sin((u / dim - 0.5) * arc) / half),
    y: y + (size * v) / dim,
  });
}

/**
 * A flat code seen at an angle: its corners (top-left, top-right, bottom-right,
 * bottom-left, for the code's square `dim` × `dim` modules) land at these points.
 */
export function tilted(corners: [Pt, Pt, Pt, Pt]): Scene['place'] {
  // The square-to-quadrilateral homography (Heckbert).
  const [p0, p1, p2, p3] = corners;
  const sx = p0.x - p1.x + p2.x - p3.x;
  const sy = p0.y - p1.y + p2.y - p3.y;
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;
  const a = p1.x - p0.x + g * p1.x;
  const b = p3.x - p0.x + h * p3.x;
  const d = p1.y - p0.y + g * p1.y;
  const e = p3.y - p0.y + h * p3.y;
  return (u, v, dim) => {
    const s = u / dim;
    const t = v / dim;
    const w = g * s + h * t + 1;
    return { x: (a * s + b * t + p0.x) / w, y: (d * s + e * t + p0.y) / w };
  };
}
