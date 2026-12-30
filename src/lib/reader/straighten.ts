/**
 * Straightening for QR codes the decoder cannot find on its own: printed on
 * bent or crumpled paper, photographed at a steep angle, or with corner
 * squares of noticeably different sizes.
 *
 * 1. Find finder patterns (the three big corner squares) by their nesting: a
 *    dark square inside a light ring inside a dark ring. Nesting survives
 *    bending and perspective far better than the exact 1:1:3:1:1 proportions
 *    decoders look for. The outer ring may be broken on one side by glare or
 *    blur, or run into decoration printed right up to the code.
 * 2. Take three that form the corner of one code, and estimate its size. The
 *    sizes worth searching are those whose timing patterns then read.
 * 3. Fit a smooth map from module positions to the photo through the finder
 *    corners, plus a guess for the code's fourth corner (which has no finder).
 *    The guess is moved step by step around its most likely position, and
 *    the guesses that read the alignment pattern there are tried first.
 * 4. Sample every module and redraw the code clean and flat. The decoder then
 *    reads that drawing; its Reed-Solomon error correction rejects the
 *    guesses that are wrong.
 */

import { bilinear, integral, rectSum, type Gray, type Rgba } from './pixels';
import { repairModules } from './repair';

export type Pt = { x: number; y: number };

/** One drawing of the code to try, and where its corners lie in the source image. */
export type StraightenAttempt = { image: Rgba; corners: [Pt, Pt, Pt, Pt] };

// ---------------------------------------------------------------------------
// Black and white
// ---------------------------------------------------------------------------

/** Dark (1) where a pixel is clearly darker than the mean of its surroundings. */
export function binarizeAdaptive(gray: Gray, window: number, k = 0.12): Uint8Array {
  const { width, height, data } = gray;
  const sat = integral(data, width, height);
  const r = Math.max(1, Math.floor(window / 2));
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height, y + r + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width, x + r + 1);
      const mean = rectSum(sat, width, height, x0, y0, x1, y1) / ((x1 - x0) * (y1 - y0));
      out[y * width + x] = data[y * width + x] < mean * (1 - k) ? 1 : 0;
    }
  }
  return out;
}

/** Dark (1) below the Otsu threshold of the whole image. */
export function binarizeGlobal(gray: Gray): Uint8Array {
  const histogram = new Float64Array(256);
  for (const v of gray.data) histogram[v]++;
  const total = gray.data.length;
  let sum = 0;
  for (let v = 0; v < 256; v++) sum += v * histogram[v];
  let sumBelow = 0;
  let countBelow = 0;
  let best = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t++) {
    countBelow += histogram[t];
    if (countBelow === 0 || countBelow === total) continue;
    sumBelow += t * histogram[t];
    const meanBelow = sumBelow / countBelow;
    const meanAbove = (sum - sumBelow) / (total - countBelow);
    const between = countBelow * (total - countBelow) * (meanBelow - meanAbove) ** 2;
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return Uint8Array.from(gray.data, (v) => (v <= threshold ? 1 : 0));
}

/**
 * Cleans up dark pixels with a (2r + 1)² square: first removes dark lines and
 * specks thinner than that (show-through, hairs, scratches), then fills light
 * specks of the same size (worn or speckled print). Anything wider is kept.
 */
export function cleanDark(bin: Uint8Array, width: number, height: number, r: number): Uint8Array {
  if (r < 1) return bin;
  /** all: dark only where the whole square is dark (erode); otherwise where any of it is (dilate). */
  const pass = (src: Uint8Array, all: boolean) => {
    const sat = integral(src, width, height);
    const out = new Uint8Array(src.length);
    for (let y = 0; y < height; y++) {
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(height, y + r + 1);
      for (let x = 0; x < width; x++) {
        const x0 = Math.max(0, x - r);
        const x1 = Math.min(width, x + r + 1);
        const count = rectSum(sat, width, height, x0, y0, x1, y1);
        out[y * width + x] = all ? (count === (x1 - x0) * (y1 - y0) ? 1 : 0) : count > 0 ? 1 : 0;
      }
    }
    return out;
  };
  const opened = pass(pass(bin, true), false);
  return pass(pass(opened, false), true);
}

// ---------------------------------------------------------------------------
// Connected regions
// ---------------------------------------------------------------------------

type Region = {
  dark: boolean;
  area: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  sumX: number;
  sumY: number;
  /** Touches the edge of the image, so it cannot be enclosed by anything. */
  border: boolean;
};

type Regions = { labels: Int32Array; list: Region[] };

/** Labels connected dark (8-connected) and light (4-connected) regions. */
export function regions(bin: Uint8Array, width: number, height: number): Regions {
  const n = width * height;
  const parent = new Int32Array(n);
  const find = (i: number) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      parent[i] = i;
      const c = bin[i];
      if (x > 0 && bin[i - 1] === c) union(i, i - 1);
      if (y > 0) {
        if (bin[i - width] === c) union(i, i - width);
        if (c === 1) {
          if (x > 0 && bin[i - width - 1] === 1) union(i, i - width - 1);
          if (x < width - 1 && bin[i - width + 1] === 1) union(i, i - width + 1);
        }
      }
    }
  }
  const labels = new Int32Array(n);
  const ids = new Int32Array(n).fill(-1);
  const list: Region[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const root = find(i);
      let id = ids[root];
      if (id < 0) {
        id = ids[root] = list.length;
        list.push({ dark: bin[i] === 1, area: 0, minX: x, maxX: x, minY: y, maxY: y, sumX: 0, sumY: 0, border: false });
      }
      labels[i] = id;
      const r = list[id];
      r.area++;
      r.sumX += x;
      r.sumY += y;
      if (x < r.minX) r.minX = x;
      if (x > r.maxX) r.maxX = x;
      if (y > r.maxY) r.maxY = y;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) r.border = true;
    }
  }
  return { labels, list };
}

// ---------------------------------------------------------------------------
// Finder patterns
// ---------------------------------------------------------------------------

export type Finder = {
  x: number;
  y: number;
  /** Estimated module size in pixels. */
  module: number;
  inner: number;
  ring: number;
  outer: number;
  /** The outer ring is broken on one side (glare, blur), so the light ring runs out into the background. */
  open: boolean;
};

/** The first `count` runs of equal labels from (x, y) in direction (dx, dy). */
function runs(labels: Int32Array, width: number, height: number, x: number, y: number, dx: number, dy: number, count: number) {
  const out: { label: number; length: number }[] = [];
  let current = -1;
  let length = 0;
  while (x >= 0 && y >= 0 && x < width && y < height) {
    const label = labels[y * width + x];
    if (label !== current) {
      if (length) {
        out.push({ label: current, length });
        if (out.length === count) return out;
      }
      current = label;
      length = 0;
    }
    length++;
    x += dx;
    y += dy;
  }
  if (length) out.push({ label: current, length });
  return out;
}

/**
 * A bullseye: a dark centre, inside a closed light ring, inside a dark ring.
 * `core` is the centre's half-width in modules (1.5 for a finder pattern,
 * 0.5 for an alignment pattern); each ring is one module wide. `sides` is how
 * many of the four directions out from the centre must show both rings.
 */
type Bullseye = { core: number; minArea: number; lightToCore: [number, number]; outerMax: number; sides: number };

/**
 * The outer ring of a finder is set apart by a light separator; an alignment
 * pattern's is not. A finder may be open on one side; the small alignment
 * pattern would then look like any dark speck.
 */
const FINDER: Bullseye = { core: 1.5, minArea: 9, lightToCore: [0.6, 5], outerMax: 2.5, sides: 3 };
const ALIGNMENT: Bullseye = { core: 0.5, minArea: 2, lightToCore: [2.5, 24], outerMax: Infinity, sides: 4 };

function bullseye(r: Regions, width: number, height: number, id: number, shape: Bullseye): Finder | null {
  const { labels, list } = r;
  const c = list[id];
  if (!c.dark || c.border || c.area < shape.minArea) return null;
  const bw = c.maxX - c.minX + 1;
  const bh = c.maxY - c.minY + 1;
  if (bw > 3 * bh || bh > 3 * bw || c.area < 0.4 * bw * bh) return null;
  const cx = Math.round(c.sumX / c.area);
  const cy = Math.round(c.sumY / c.area);
  if (labels[cy * width + cx] !== id) return null;

  const sides: { ring: number; outer: number }[] = [];
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    const [a, b, d] = runs(labels, width, height, cx, cy, dx, dy, 3);
    if (!a || a.label !== id || !b || !d) continue;
    const m = a.length / shape.core;
    if (b.length < 0.3 * m || b.length > 2.5 * m || d.length < 0.3 * m || d.length > shape.outerMax * m) continue;
    sides.push({ ring: b.label, outer: d.label });
  }
  // The sides that agree on which regions are the two rings.
  const agreeing = sides
    .map((s) => sides.filter((t) => t.ring === s.ring && t.outer === s.outer))
    .reduce((best, group) => (group.length > best.length ? group : best), [] as typeof sides);
  if (agreeing.length < shape.sides) return null;
  const { ring, outer } = agreeing[0];
  const open = agreeing.length < 4;
  // An open light ring has joined the background, so its size says nothing.
  const light = list[ring];
  const [lo, hi] = shape.lightToCore;
  if (!open && (light.border || light.area < lo * c.area || light.area > hi * c.area)) return null;
  // From the centre's area: lengths along the image's rows and columns would grow as the code turns.
  const size = Math.sqrt(c.area) / (2 * shape.core);
  return { x: c.sumX / c.area, y: c.sumY / c.area, module: size, inner: id, ring, outer, open };
}

/** Finder patterns: the three big corner squares. */
export function findFinders(r: Regions, width: number, height: number): Finder[] {
  const found: Finder[] = [];
  r.list.forEach((_, id) => {
    const f = bullseye(r, width, height, id, FINDER);
    if (f) found.push(f);
  });

  // The same pattern can be found twice through noise; keep a closed one, then the larger.
  found.sort((a, b) => Number(a.open) - Number(b.open) || b.module - a.module);
  const kept: Finder[] = [];
  for (const f of found) {
    if (!kept.some((k) => Math.hypot(k.x - f.x, k.y - f.y) < 2 * Math.max(k.module, f.module))) kept.push(f);
  }
  return kept;
}

/**
 * The alignment pattern nearest `at` (a small bullseye near the fourth corner
 * of codes of version 2 and up), or null if none is close enough.
 */
export function findAlignment(r: Regions, width: number, height: number, at: Pt, moduleSize: number): Pt | null {
  const reach = Math.ceil(2 * moduleSize);
  const seen = new Set<number>();
  let best: { p: Pt; d: number } | null = null;
  for (let y = Math.max(0, Math.round(at.y) - reach); y <= Math.min(height - 1, Math.round(at.y) + reach); y++) {
    for (let x = Math.max(0, Math.round(at.x) - reach); x <= Math.min(width - 1, Math.round(at.x) + reach); x++) {
      const id = r.labels[y * width + x];
      if (seen.has(id)) continue;
      seen.add(id);
      if (r.list[id].area > 4 * moduleSize * moduleSize) continue;
      const found = bullseye(r, width, height, id, ALIGNMENT);
      if (!found || found.module < 0.5 * moduleSize || found.module > 2 * moduleSize) continue;
      const d = Math.hypot(found.x - at.x, found.y - at.y);
      if (!best || d < best.d) best = { p: { x: found.x, y: found.y }, d };
    }
  }
  return best && best.d < 1.6 * moduleSize ? best.p : null;
}

export type CodeCorner = { tl: Finder; tr: Finder; bl: Finder; score: number };

/**
 * Sets of three finders that look like the corner of one code: two roughly
 * equal sides at roughly a right angle, with modules of similar size. Bending
 * and perspective are allowed for generously.
 */
export function codeCorners(finders: Finder[], limit = 3): CodeCorner[] {
  const pool = finders.slice(0, 16);
  const out: CodeCorner[] = [];
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      for (let k = j + 1; k < pool.length; k++) {
        const three = [pool[i], pool[j], pool[k]];
        let best: CodeCorner | null = null;
        for (let c = 0; c < 3; c++) {
          const a = three[c];
          const b = three[(c + 1) % 3];
          const d = three[(c + 2) % 3];
          const v1 = { x: b.x - a.x, y: b.y - a.y };
          const v2 = { x: d.x - a.x, y: d.y - a.y };
          const l1 = Math.hypot(v1.x, v1.y);
          const l2 = Math.hypot(v2.x, v2.y);
          const sizes = [a.module, b.module, d.module];
          if (Math.max(...sizes) > 2.2 * Math.min(...sizes)) continue;
          const ratio = Math.max(l1, l2) / Math.min(l1, l2);
          const cos = (v1.x * v2.x + v1.y * v2.y) / (l1 * l2);
          if (ratio > 1.7 || Math.abs(cos) > 0.5) continue;
          const span = l1 / ((a.module + b.module) / 2);
          if (span < 9 || span > 200) continue;
          const score =
            Math.abs(cos) +
            (ratio - 1) +
            0.5 * Math.abs(Math.log(b.module / a.module)) +
            0.5 * Math.abs(Math.log(d.module / a.module)) +
            0.5 * three.filter((f) => f.open).length;
          if (best && best.score <= score) continue;
          // Image y points down: a normal (unmirrored) code has TR clockwise of BL.
          const clockwise = v1.x * v2.y - v1.y * v2.x > 0;
          best = { tl: a, tr: clockwise ? b : d, bl: clockwise ? d : b, score };
        }
        if (best) out.push(best);
      }
    }
  }
  return out.sort((a, b) => a.score - b.score).slice(0, limit);
}

/** Likely versions (1-40) for a code with these finders, best guess first. */
export function versionGuesses(c: CodeCorner): number[] {
  const across = Math.hypot(c.tr.x - c.tl.x, c.tr.y - c.tl.y) / ((c.tl.module + c.tr.module) / 2);
  const down = Math.hypot(c.bl.x - c.tl.x, c.bl.y - c.tl.y) / ((c.tl.module + c.bl.module) / 2);
  const estimate = ((across + down) / 2 + 7 - 17) / 4;
  const v = Math.min(40, Math.max(1, Math.round(estimate)));
  const next = estimate > v ? v + 1 : v - 1;
  const other = estimate > v ? v - 1 : v + 1;
  return [v, next, other].filter((x) => x >= 1 && x <= 40);
}

// ---------------------------------------------------------------------------
// Mapping module positions to the image
// ---------------------------------------------------------------------------

/**
 * A known point: module coordinates (u, v) seen at image position (x, y).
 * With `along`, only the position in that direction is known (timing
 * pattern edges are sharp along the line, vague across it).
 */
export type Control = { u: number; v: number; x: number; y: number; w: number; along?: Pt };
type Mapping = (u: number, v: number) => Pt;

/**
 * Corner points of one finder, located on its light ring and centre square.
 * An open finder's light ring has no corners of its own, so only its centre
 * square is used.
 */
export function finderControls(r: Regions, width: number, f: Finder, ex: Pt, ey: Pt, ou: number, ov: number): Control[] {
  const box = r.list[f.open ? f.inner : f.ring];
  const dirs: [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const ringBest = dirs.map(() => ({ score: -Infinity, x: 0, y: 0 }));
  const innerBest = dirs.map(() => ({ score: -Infinity, x: 0, y: 0 }));
  for (let y = box.minY; y <= box.maxY; y++) {
    for (let x = box.minX; x <= box.maxX; x++) {
      const label = r.labels[y * width + x];
      const isInner = label === f.inner;
      if (label !== f.ring && !isInner) continue;
      dirs.forEach(([su, sv], k) => {
        const dx = su * ex.x + sv * ey.x;
        const dy = su * ex.y + sv * ey.y;
        const score = (x - f.x) * dx + (y - f.y) * dy;
        if (score > ringBest[k].score) ringBest[k] = { score, x, y };
        if (isInner && score > innerBest[k].score) innerBest[k] = { score, x, y };
      });
    }
  }
  const controls: Control[] = [{ u: ou + 3.5, v: ov + 3.5, x: f.x, y: f.y, w: 2 }];
  // The extreme pixel centre sits half a pixel inside the true corner.
  const out = (p: Pt, [su, sv]: [number, number]): Pt => ({
    x: p.x + 0.5 * Math.sign(su * ex.x + sv * ey.x),
    y: p.y + 0.5 * Math.sign(su * ex.y + sv * ey.y),
  });
  dirs.forEach((d, k) => {
    const a = out(ringBest[k], d);
    const b = out(innerBest[k], d);
    if (!f.open) controls.push({ u: ou + (d[0] < 0 ? 1 : 6), v: ov + (d[1] < 0 ? 1 : 6), ...a, w: 1 });
    controls.push({ u: ou + (d[0] < 0 ? 2 : 5), v: ov + (d[1] < 0 ? 2 : 5), ...b, w: 1 });
  });
  return controls;
}

/** Solves A·x = b (n × n) by Gaussian elimination; null when singular. */
function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(m[k][i]) > Math.abs(m[p][i])) p = k;
    if (Math.abs(m[p][i]) < 1e-12) return null;
    [m[i], m[p]] = [m[p], m[i]];
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const f = m[k][i] / m[i][i];
      for (let j = i; j <= n; j++) m[k][j] -= f * m[i][j];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/**
 * Weighted least squares for rows · x ≈ targets. `damping[i]` holds term i
 * near zero unless the points really call for it.
 */
function leastSquares(rows: number[][], targets: number[], weights: number[], damping: number[] = []): number[] | null {
  const n = rows[0].length;
  const ata = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const atb = new Array<number>(n).fill(0);
  rows.forEach((row, k) => {
    const w = weights[k];
    for (let i = 0; i < n; i++) {
      atb[i] += w * row[i] * targets[k];
      for (let j = 0; j < n; j++) ata[i][j] += w * row[i] * row[j];
    }
  });
  damping.forEach((d, i) => (ata[i][i] += d));
  return solve(ata, atb);
}

/** Normalises coordinates so the fits stay well conditioned. */
function frame(points: Control[], dim: number) {
  const mx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const my = points.reduce((s, p) => s + p.y, 0) / points.length;
  const scale = Math.max(1, ...points.map((p) => Math.hypot(p.x - mx, p.y - my)));
  return {
    pts: points.map((p) => ({ ...p, u: p.u / dim, v: p.v / dim, x: (p.x - mx) / scale, y: (p.y - my) / scale })),
    back: (x: number, y: number): Pt => ({ x: x * scale + mx, y: y * scale + my }),
  };
}

/** Perspective (homography) fit: a flat code seen at an angle. Uses fully known points only. */
export function fitPerspective(points: Control[], dim: number): Mapping | null {
  const { pts, back } = frame(
    points.filter((p) => !p.along),
    dim,
  );
  const rows: number[][] = [];
  const targets: number[] = [];
  const weights: number[] = [];
  for (const p of pts) {
    rows.push([p.u, p.v, 1, 0, 0, 0, -p.u * p.x, -p.v * p.x]);
    targets.push(p.x);
    rows.push([0, 0, 0, p.u, p.v, 1, -p.u * p.y, -p.v * p.y]);
    targets.push(p.y);
    weights.push(p.w, p.w);
  }
  const h = leastSquares(rows, targets, weights);
  if (!h) return null;
  return (u, v) => {
    const a = u / dim;
    const b = v / dim;
    const w = h[6] * a + h[7] * b + 1;
    return back((h[0] * a + h[1] * b + h[2]) / w, (h[3] * a + h[4] * b + h[5]) / w);
  };
}

/**
 * Polynomial x(u, v) and y(u, v), fitted together so that a point known only
 * along one direction constrains just that combination of x and y.
 */
function fitPolynomial(points: Control[], dim: number, basis: (u: number, v: number) => number[], damping: number[]) {
  const { pts, back } = frame(points, dim);
  const n = basis(0, 0).length;
  const zeros = new Array<number>(n).fill(0);
  const rows: number[][] = [];
  const targets: number[] = [];
  const weights: number[] = [];
  for (const p of pts) {
    const b = basis(p.u, p.v);
    if (p.along) {
      rows.push([...b.map((t) => t * p.along!.x), ...b.map((t) => t * p.along!.y)]);
      targets.push(p.x * p.along.x + p.y * p.along.y);
      weights.push(p.w);
    } else {
      rows.push([...b, ...zeros], [...zeros, ...b]);
      targets.push(p.x, p.y);
      weights.push(p.w, p.w);
    }
  }
  const total = pts.reduce((s, p) => s + p.w, 0);
  const scaled = [...damping, ...new Array<number>(n - damping.length).fill(0)].map((d) => d * total);
  const c = leastSquares(rows, targets, weights, [...scaled, ...scaled]);
  if (!c) return null;
  const cx = c.slice(0, n);
  const cy = c.slice(n);
  return (u: number, v: number) => {
    const b = basis(u / dim, v / dim);
    return back(
      b.reduce((s, t, i) => s + t * cx[i], 0),
      b.reduce((s, t, i) => s + t * cy[i], 0),
    );
  };
}

/** Quadratic fit: allows a code that bends, which no flat-plane model can. */
export function fitCurved(points: Control[], dim: number): Mapping | null {
  return fitPolynomial(points, dim, (u, v) => [1, u, v, u * u, u * v, v * v], []);
}

/**
 * Cubic fit, for labels wrapped round a pipe or bottle (squeezed towards both
 * edges, an S-shaped curve a quadratic cannot follow). The cubic terms are
 * damped so the fit stays calm where there are few points.
 */
export function fitCubic(points: Control[], dim: number): Mapping | null {
  const d = 1e-6;
  return fitPolynomial(
    points,
    dim,
    (u, v) => [1, u, v, u * u, u * v, v * v, u * u * u, u * u * v, u * v * v, v * v * v],
    [0, 0, 0, 0, 0, 0, d, d, d, d],
  );
}

/**
 * Where the timing pattern (the dotted line of alternating modules between
 * two finders, in module row 6 or column 6) changes between dark and light,
 * read along the line the mapping predicts: where it happens (`t`, in the
 * mapping's module units, and `p` in the image) and whether it enters a dark
 * module. In order from the top-left finder.
 */
export function timingTransitions(gray: Gray, map: Mapping, dim: number, along: 'u' | 'v') {
  const step = 0.08;
  const values: number[] = [];
  const ts: number[] = [];
  // From the middle of one finder's separator to the middle of the other's.
  for (let t = 7.5; t <= dim - 7.5; t += step) {
    let sum = 0;
    for (const across of [6.3, 6.5, 6.7]) {
      const p = along === 'u' ? map(t, across) : map(across, t);
      sum += bilinear(gray, p.x, p.y);
    }
    values.push(sum / 3);
    ts.push(t);
  }
  let threshold = values.reduce((s, x) => s + x, 0) / values.length;
  for (let i = 0; i < 8; i++) {
    const lo = values.filter((x) => x < threshold);
    const hi = values.filter((x) => x >= threshold);
    if (!lo.length || !hi.length) return [];
    threshold = (lo.reduce((s, x) => s + x, 0) / lo.length + hi.reduce((s, x) => s + x, 0) / hi.length) / 2;
  }
  const out: { t: number; p: Pt; entersDark: boolean }[] = [];
  for (let i = 1; i < values.length; i++) {
    const dark = values[i] < threshold;
    if (dark !== values[i - 1] < threshold) {
      const t = (ts[i] + ts[i - 1]) / 2;
      out.push({ t, p: along === 'u' ? map(t, 6.5) : map(6.5, t), entersDark: dark });
    }
  }
  return out;
}

/**
 * Control points on the timing pattern's module boundaries (8 to dim - 8).
 * Each change is matched to the nearest boundary of the right kind (timing
 * modules at even positions are dark), so a missed or extra change costs one
 * point instead of shifting all of them. They constrain the position along
 * the line only.
 */
function timingControls(gray: Gray, map: Mapping, dim: number, along: 'u' | 'v'): Control[] {
  const out: Control[] = [];
  const used = new Set<number>();
  for (const { t, p, entersDark } of timingTransitions(gray, map, dim, along)) {
    const k = Math.round(t);
    if (Math.abs(t - k) > 0.4 || k < 8 || k > dim - 8 || used.has(k)) continue;
    if (entersDark !== (k % 2 === 0)) continue;
    used.add(k);
    const a = along === 'u' ? map(k - 0.5, 6.5) : map(6.5, k - 0.5);
    const b = along === 'u' ? map(k + 0.5, 6.5) : map(6.5, k + 0.5);
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const dir = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    out.push(along === 'u' ? { u: k, v: 6.5, ...p, w: 1, along: dir } : { u: 6.5, v: k, ...p, w: 1, along: dir });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Sampling and redrawing
// ---------------------------------------------------------------------------

const SPOTS = [
  [0, 0],
  [0.22, 0],
  [-0.22, 0],
  [0, 0.22],
  [0, -0.22],
];

/** The grey level of module (u, v): the mean of five spots around its centre, so a thin line or speck counts for little. */
function moduleValue(gray: Gray, map: Mapping, u: number, v: number): number {
  let sum = 0;
  for (const [du, dv] of SPOTS) {
    const p = map(u + 0.5 + du, v + 0.5 + dv);
    sum += bilinear(gray, p.x, p.y);
  }
  return sum / SPOTS.length;
}

/**
 * Every module read through the mapping: its grey level (with blur undone,
 * see unblur), and the threshold between dark and light.
 */
export function sampleModules(gray: Gray, map: Mapping, dim: number): { values: Float32Array; threshold: number } {
  const raw = new Float32Array(dim * dim);
  for (let v = 0; v < dim; v++) {
    for (let u = 0; u < dim; u++) raw[v * dim + u] = moduleValue(gray, map, u, v);
  }
  const values = unblur(raw, dim) ?? raw;
  // Threshold halfway between the dark and light groups (two-means).
  let t = values.reduce((s, x) => s + x, 0) / values.length;
  for (let i = 0; i < 12; i++) {
    let lo = 0;
    let nLo = 0;
    let hi = 0;
    let nHi = 0;
    for (const x of values) {
      if (x < t) {
        lo += x;
        nLo++;
      } else {
        hi += x;
        nHi++;
      }
    }
    if (!nLo || !nHi) break;
    t = (lo / nLo + hi / nHi) / 2;
  }
  return { values, threshold: t };
}

const FINDER_ORIGINS = (dim: number) => [
  [0, 0],
  [dim - 7, 0],
  [0, dim - 7],
];

/** 1 for a dark module, 0 for light: in the finder patterns, their light border, and the margin outside the code. Null elsewhere. */
function knownDark(u: number, v: number, dim: number): number | null {
  if (u < 0 || v < 0 || u >= dim || v >= dim) return 0;
  for (const [ou, ov] of FINDER_ORIGINS(dim)) {
    if (u < ou - 1 || v < ov - 1 || u > ou + 7 || v > ov + 7) continue;
    const ring = Math.max(Math.abs(u - ou - 3), Math.abs(v - ov - 3));
    return ring === 2 || ring === 4 ? 0 : 1;
  }
  return null;
}

/**
 * Blur spreads each module into its neighbours, so a light module among dark
 * ones reads grey and may be taken for dark. How far it spreads is measured
 * on the finder patterns, whose modules are known: each reads as a mix of
 * itself, its four side neighbours and its four corner neighbours. That mix is
 * then undone for every module (projected Landweber iterations). Null when the
 * code is sharp anyway, or the finder patterns do not fit the model (as when
 * the mapping is wrong).
 */
function unblur(raw: Float32Array, dim: number): Float32Array | null {
  const mix = (f: (u: number, v: number) => number, u: number, v: number) => [
    f(u, v),
    f(u - 1, v) + f(u + 1, v) + f(u, v - 1) + f(u, v + 1),
    f(u - 1, v - 1) + f(u + 1, v - 1) + f(u - 1, v + 1) + f(u + 1, v + 1),
  ];
  const truth = (u: number, v: number) => knownDark(u, v, dim) ?? 0;
  const rows: number[][] = [];
  const targets: number[] = [];
  for (const [ou, ov] of FINDER_ORIGINS(dim)) {
    for (let v = ov; v < ov + 7; v++) {
      for (let u = ou; u < ou + 7; u++) {
        rows.push([...mix(truth, u, v), 1]);
        targets.push(raw[v * dim + u]);
      }
    }
  }
  const fit = leastSquares(rows, targets, new Array(rows.length).fill(1));
  if (!fit) return null;
  const [self, side, corner, paper] = fit;
  // Dark must read darker than light, and no neighbour count for as much as the module itself.
  if (!(self < 0) || Math.abs(side) > -self || Math.abs(corner) > -self) return null;
  if (4 * (Math.abs(side) + Math.abs(corner)) < -0.1 * self) return null;

  const blur = (x: Float32Array) => {
    const f = (u: number, v: number) => (u < 0 || v < 0 || u >= dim || v >= dim ? 0 : x[v * dim + u]);
    return x.map((_, k) => {
      const [c, s, d] = mix(f, k % dim, Math.floor(k / dim));
      return self * c + side * s + corner * d;
    });
  };
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  // A step below 2 / (largest gain)² keeps the iterations stable.
  const step = 1 / (-self + 4 * Math.abs(side) + 4 * Math.abs(corner)) ** 2;
  let dark = Float32Array.from(raw, (x) => clamp((x - paper) / (self + 4 * side + 4 * corner)));
  for (let i = 0; i < 20; i++) {
    const residual = blur(dark).map((x, k) => x + paper - raw[k]);
    const grad = blur(residual);
    dark = dark.map((x, k) => clamp(x - step * grad[k]));
  }
  return Float32Array.from(dark, (x) => 255 * (1 - x));
}

/** Draws modules as a clean black-on-white code with a quiet zone. */
export function drawModules(dark: Uint8Array, dim: number, moduleSize = 4, quiet = 4): Rgba {
  const side = (dim + 2 * quiet) * moduleSize;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let v = 0; v < dim; v++) {
    for (let u = 0; u < dim; u++) {
      if (!dark[v * dim + u]) continue;
      for (let y = 0; y < moduleSize; y++) {
        const row = ((v + quiet) * moduleSize + y) * side;
        for (let x = 0; x < moduleSize; x++) {
          const i = (row + (u + quiet) * moduleSize + x) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
      }
    }
  }
  return { data, width: side, height: side };
}

// ---------------------------------------------------------------------------
// Putting it together
// ---------------------------------------------------------------------------

/**
 * The largest share of timing-pattern modules that may read wrongly for a
 * size to be searched: the right size reads nearly all of them, even bent or
 * under glare (up to about a fifth); a wrong one gets a third or more wrong.
 */
const MAX_TIMING_MISFIT = 0.3;

/** How far (in modules) and how finely the missing fourth corner is searched. */
const SEARCH_RADIUS = 3;
const SEARCH_STEP = 0.5;

/** Search offsets ordered nearest first, so likely guesses are tried first. */
function spiral(): [number, number][] {
  const n = Math.round(SEARCH_RADIUS / SEARCH_STEP);
  const out: [number, number][] = [];
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) out.push([i * SEARCH_STEP, j * SEARCH_STEP]);
  return out.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
}

type Cell = { u: number; v: number; dark: boolean };

/** The timing patterns: modules 8 to dim - 9 of row and column 6, dark at even positions. */
function timingCells(dim: number): Cell[] {
  const out: Cell[] = [];
  for (let t = 8; t <= dim - 9; t++) out.push({ u: t, v: 6, dark: t % 2 === 0 }, { u: 6, v: t, dark: t % 2 === 0 });
  return out;
}

/** The alignment pattern nearest the fourth corner: a dark centre and outer ring around a light ring. */
function alignmentCells(dim: number): Cell[] {
  const out: Cell[] = [];
  for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) out.push({ u: dim - 7 + i, v: dim - 7 + j, dark: Math.max(Math.abs(i), Math.abs(j)) !== 1 });
  return out;
}

/**
 * The share of modules with a known value that read wrongly through `map`:
 * near 0 when the mapping (and the size guessed for it) is right, near a
 * half when it is not. Far cheaper than a decode, so guesses are ranked by it.
 */
function misfit(gray: Gray, map: Mapping, cells: Cell[]): number {
  const values = cells.map(({ u, v }) => moduleValue(gray, map, u, v));
  const mean = (dark: boolean) => {
    const own = values.filter((_, i) => cells[i].dark === dark);
    return own.reduce((s, x) => s + x, 0) / own.length;
  };
  const threshold = (mean(true) + mean(false)) / 2;
  return values.filter((x, i) => x < threshold !== cells[i].dark).length / cells.length;
}

/**
 * Every straightened drawing worth trying for the codes in this image, most
 * promising first. Lazy: the caller stops as soon as one decodes. Finding
 * finder patterns takes a while on each black-and-white version of the image,
 * so `stop` is asked before each one.
 */
export function* straightenAttempts(gray: Gray, stop: () => boolean = () => false): Generator<StraightenAttempt> {
  const { width, height } = gray;
  const longest = Math.max(width, height);
  const binarizations = [
    () => cleanDark(binarizeAdaptive(gray, longest / 8), width, height, 1),
    () => cleanDark(binarizeAdaptive(gray, longest / 8), width, height, 2),
    () => cleanDark(binarizeGlobal(gray), width, height, 1),
    () => binarizeAdaptive(gray, longest / 4),
  ];
  const tried = new Set<string>();
  const offsets = spiral();
  // Each drawing as read, then (if the decoder cannot read that) with its error
  // correction done here, counting doubtful bytes as unknown (see repair.ts).
  const attempt = function* (map: Mapping, dim: number): Generator<StraightenAttempt> {
    const corners: StraightenAttempt['corners'] = [map(0, 0), map(dim, 0), map(dim, dim), map(0, dim)];
    const { values, threshold } = sampleModules(gray, map, dim);
    yield { image: drawModules(Uint8Array.from(values, (x) => (x < threshold ? 1 : 0)), dim), corners };
    const repaired = repairModules(values, threshold, dim);
    if (repaired) yield { image: drawModules(repaired, dim), corners };
  };

  for (const binarize of binarizations) {
    if (stop()) return;
    const r = regions(binarize(), width, height);
    for (const corner of codeCorners(findFinders(r, width, height))) {
      const key = [corner.tl, corner.tr, corner.bl].map((f) => `${Math.round(f.x / 4)},${Math.round(f.y / 4)}`).join('|');
      if (tried.has(key)) continue;
      tried.add(key);

      const unit = (a: Finder, b: Finder) => {
        const l = Math.hypot(b.x - a.x, b.y - a.y);
        return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
      };
      const ex = unit(corner.tl, corner.tr);
      const ey = unit(corner.tl, corner.bl);
      const moduleSize = (corner.tl.module + corner.tr.module + corner.bl.module) / 3;
      const finderPoints = (dim: number) => [
        ...finderControls(r, width, corner.tl, ex, ey, 0, 0),
        ...finderControls(r, width, corner.tr, ex, ey, dim - 7, 0),
        ...finderControls(r, width, corner.bl, ex, ey, 0, dim - 7),
      ];

      // Counting the timing pattern gives the size when it can be read. Sizes
      // around the estimate are added and all are ranked by how well their
      // timing patterns then read; when one reads well, the ones that barely
      // read are wrong and not worth searching. When none does (a sharp bend
      // can throw the timing patterns off), the estimates are tried in order.
      const guesses = versionGuesses(corner);
      const probeDim = 17 + 4 * guesses[0];
      const probe = fitPerspective(finderPoints(probeDim), probeDim);
      const counted = probe
        ? (['u', 'v'] as const)
            .map((along) => (timingTransitions(gray, probe, probeDim, along).length + 15 - 17) / 4)
            .filter((v) => Number.isInteger(v) && v >= 1 && v <= 40)
        : [];
      const estimated = [...new Set([...counted.slice(0, 1), ...guesses])];
      const versions = [...new Set([...estimated, ...counted, guesses[0] - 2, guesses[0] + 2])].filter((v) => v >= 1 && v <= 40);

      const plans = versions.flatMap((version) => {
        const dim = 17 + 4 * version;
        const base = finderPoints(dim);
        const flat = fitPerspective(base, dim);
        if (!flat) return [];

        // The alignment pattern pins down the corner that has no finder.
        const anchors = [...base];
        const aligned = version >= 2 ? findAlignment(r, width, height, flat(dim - 6.5, dim - 6.5), moduleSize) : null;
        if (aligned) anchors.push({ u: dim - 6.5, v: dim - 6.5, ...aligned, w: 4 });

        // The timing patterns show how the code stretches along its top and
        // left edges. Each round reads them along a better-fitting line.
        let guide = (aligned && fitCurved(anchors, dim)) || flat;
        let timing: Control[] = [];
        for (let round = 0; round < 2; round++) {
          timing = [...timingControls(gray, guide, dim, 'u'), ...timingControls(gray, guide, dim, 'v')];
          guide = (timing.length >= 4 && fitCubic([...anchors, ...timing], dim)) || guide;
        }
        const cells = timingCells(dim);
        const score = Math.min(misfit(gray, guide, cells), misfit(gray, flat, cells));
        return [{ version, dim, flat, aligned, guide, points: [...anchors, ...timing], score }];
      });
      const ranked = [...plans].sort((a, b) => a.score - b.score).filter((p) => p.score <= MAX_TIMING_MISFIT);
      const likely = ranked.length ? ranked : plans.filter((p) => estimated.includes(p.version));

      for (const { version, dim, flat, aligned, guide, points } of likely) {
        if (aligned) {
          for (const fit of [fitCurved, fitCubic, fitPerspective]) {
            const map = fit(points, dim);
            if (map) yield* attempt(map, dim);
          }
        }

        // Otherwise (or if that failed) search around the fourth corner, first
        // where the curve through the timing patterns puts it, then where a
        // flat code would have it.
        const starts: Pt[] = [];
        for (const predict of [guide, flat]) {
          const p = predict(dim, dim);
          if (!starts.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < moduleSize)) starts.push(p);
        }
        const fourths: Mapping[] = [];
        for (const guess of starts) {
          const stepU = flat(dim + 1, dim);
          const stepV = flat(dim, dim + 1);
          const corner0 = flat(dim, dim);
          const du = { x: stepU.x - corner0.x, y: stepU.y - corner0.y };
          const dv = { x: stepV.x - corner0.x, y: stepV.y - corner0.y };
          for (const [i, j] of offsets) {
            const fourth = { u: dim, v: dim, x: guess.x + i * du.x + j * dv.x, y: guess.y + i * du.y + j * dv.y, w: 6 };
            for (const fit of [fitCurved, fitCubic]) {
              const map = fit([...points, fourth], dim);
              if (map) fourths.push(map);
            }
          }
        }
        // From version 2 the alignment pattern sits near the fourth corner: the
        // guesses that read it correctly come first.
        const ordered =
          version >= 2
            ? fourths.map((map) => ({ map, score: misfit(gray, map, alignmentCells(dim)) })).sort((a, b) => a.score - b.score)
            : fourths.map((map) => ({ map }));
        for (const { map } of ordered) yield* attempt(map, dim);
      }
    }
  }
}
