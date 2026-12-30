/**
 * Synthetic photos of QR codes in poor condition, for testing the reader:
 * bent paper, steep angles, mirrored codes seen through the back of a sheet,
 * shadows, glare, faded print, lines across the code, a logo over the middle,
 * decoration right up to the code's edge, blur and grain. Deterministic, so a
 * failing test fails the same way every time.
 */

import QRCode from 'qrcode';
import { bilinear, smooth, toGray, type Rgba } from '@/lib/reader/pixels';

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

/**
 * What a phone camera does to a sharp scene after the optics: motion blur
 * (`motion` pixels long at `angle` radians), sensor noise (`noise`, Gaussian
 * sigma in grey levels) and JPEG compression at `jpeg` quality (1-100, as
 * 8 × 8 DCT blocks quantised with the standard luminance table).
 */
export function degrade(
  image: Rgba,
  { motion = 0, angle = 0, noise = 0, jpeg = 0 }: { motion?: number; angle?: number; noise?: number; jpeg?: number },
  seed = 1,
): Rgba {
  const { width, height } = image;
  let g = toGray(image).data.map((v) => v) as Uint8ClampedArray;
  if (motion > 0) {
    const steps = Math.max(2, Math.ceil(motion) * 2);
    const out = new Uint8ClampedArray(g.length);
    const src = { data: g, width, height };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let sum = 0;
        for (let k = 0; k < steps; k++) {
          const t = (k / (steps - 1) - 0.5) * motion;
          sum += bilinear(src, x + t * Math.cos(angle), y + t * Math.sin(angle));
        }
        out[y * width + x] = sum / steps;
      }
    }
    g = out;
  }
  if (noise > 0) {
    const rand = random(seed);
    for (let i = 0; i < g.length; i++) {
      // Box-Muller.
      const n = Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());
      g[i] = g[i] + noise * n;
    }
  }
  if (jpeg > 0) g = jpegLuma(g, width, height, jpeg);
  const data = new Uint8ClampedArray(width * height * 4);
  g.forEach((v, i) => {
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  });
  return { data, width, height };
}

const JPEG_LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22,
  37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];

/** JPEG's lossy step on a grey image: blockwise DCT, quantise, inverse. */
function jpegLuma(g: Uint8ClampedArray, width: number, height: number, quality: number): Uint8ClampedArray {
  const s = quality < 50 ? 5000 / quality : 200 - 2 * quality;
  const q = JPEG_LUMA.map((v) => Math.max(1, Math.floor((v * s + 50) / 100)));
  const c = (k: number) => (k === 0 ? Math.SQRT1_2 : 1);
  const cos = Array.from({ length: 64 }, (_, i) => Math.cos(((2 * (i >> 3) + 1) * (i & 7) * Math.PI) / 16)); // [x][u]
  const out = new Uint8ClampedArray(g.length);
  const block = new Float64Array(64);
  const coef = new Float64Array(64);
  for (let by = 0; by < height; by += 8) {
    for (let bx = 0; bx < width; bx += 8) {
      for (let i = 0; i < 64; i++) block[i] = g[Math.min(height - 1, by + (i >> 3)) * width + Math.min(width - 1, bx + (i & 7))] - 128;
      for (let v = 0; v < 8; v++) {
        for (let u = 0; u < 8; u++) {
          let sum = 0;
          for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) sum += block[y * 8 + x] * cos[x * 8 + u] * cos[y * 8 + v];
          const f = (c(u) * c(v) * sum) / 4;
          coef[v * 8 + u] = Math.round(f / q[v * 8 + u]) * q[v * 8 + u];
        }
      }
      for (let y = 0; y < 8 && by + y < height; y++) {
        for (let x = 0; x < 8 && bx + x < width; x++) {
          let sum = 0;
          for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) sum += c(u) * c(v) * coef[v * 8 + u] * cos[x * 8 + u] * cos[y * 8 + v];
          out[(by + y) * width + bx + x] = sum / 4 + 128;
        }
      }
    }
  }
  return out;
}
