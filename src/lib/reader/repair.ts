/**
 * Repairs a QR code read off a photo before the decoder sees it, by doing the
 * code's own error correction with "unknown" bytes.
 *
 * Every QR code carries Reed-Solomon error correction. It can put right a
 * number of wrong bytes, or twice as many bytes that are known to be unknown
 * (erasures). The decoder takes every byte as read, so a logo over the middle
 * of a code, or glare, uses the allowance up twice as fast as it needs to.
 * Here the bytes most likely to be wrong are marked unknown first: those under
 * a patch with no QR pattern in it (a logo, or the blank around one), then
 * those whose modules were hardest to tell dark from light.
 */

import QRCode, { type QRCodeErrorCorrectionLevel } from 'qrcode';
import { getBlocksCount, getTotalCodewordsCount } from 'qrcode/lib/core/error-correction-code';

// ---------------------------------------------------------------------------
// Arithmetic in GF(256), the field QR codes' error correction works in
// ---------------------------------------------------------------------------

const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++, x = x & 0x80 ? (x << 1) ^ 0x11d : x << 1) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
}
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const div = (a: number, b: number) => (a ? EXP[LOG[a] + 255 - LOG[b]] : 0);
const inverse = (a: number) => EXP[255 - LOG[a]];
/** α^e, for any whole e. */
const alpha = (e: number) => EXP[((e % 255) + 255) % 255];

/** Polynomials are arrays of coefficients, highest power first. */
function evaluate(p: number[], x: number): number {
  let y = p[0];
  for (let i = 1; i < p.length; i++) y = mul(y, x) ^ p[i];
  return y;
}

function scale(p: number[], x: number): number[] {
  return p.map((c) => mul(c, x));
}

function add(p: number[], q: number[]): number[] {
  const out = new Array<number>(Math.max(p.length, q.length)).fill(0);
  p.forEach((c, i) => (out[i + out.length - p.length] ^= c));
  q.forEach((c, i) => (out[i + out.length - q.length] ^= c));
  return out;
}

function times(p: number[], q: number[]): number[] {
  const out = new Array<number>(p.length + q.length - 1).fill(0);
  for (let i = 0; i < p.length; i++) for (let j = 0; j < q.length; j++) out[i + j] ^= mul(p[i], q[j]);
  return out;
}

// ---------------------------------------------------------------------------
// Reed-Solomon decoding with erasures
// ---------------------------------------------------------------------------

/**
 * Error correction bytes that must be left unused for a block to count as
 * repaired. Without this, marking many bytes unknown would leave so little
 * check that a wrong guess could pass for a repair.
 */
export const SPARE = 4;

/**
 * Corrects one block (data bytes, then its `ecc` error correction bytes) of
 * QR's Reed-Solomon code: generator α = 2, first root α⁰. `erasures` are the
 * indexes of bytes known to be unknown. Each unknown byte uses one byte of the
 * allowance, each wrong one two; null when more than that is needed.
 */
export function correctBlock(block: number[], ecc: number, erasures: number[]): number[] | null {
  const n = block.length;
  const f = erasures.length;
  if (f + SPARE > ecc) return null;
  const msg = block.slice();
  for (const p of erasures) msg[p] = 0;
  const syndromes = Array.from({ length: ecc }, (_, i) => evaluate(msg, alpha(i)));
  if (syndromes.every((s) => s === 0)) return msg;

  // Syndromes with the erasures taken out, so Berlekamp-Massey finds only the errors.
  const forney = syndromes.slice();
  for (const p of erasures) {
    const x = alpha(n - 1 - p);
    for (let j = 0; j < forney.length - 1; j++) forney[j] = mul(forney[j], x) ^ forney[j + 1];
  }
  let locator = [1];
  let previous = [1];
  for (let k = 0; k < ecc - f; k++) {
    let delta = forney[k];
    for (let j = 1; j < locator.length && j <= k; j++) delta ^= mul(locator[locator.length - 1 - j], forney[k - j]);
    previous = [...previous, 0];
    if (delta !== 0) {
      if (previous.length > locator.length) {
        const next = scale(previous, delta);
        previous = scale(locator, inverse(delta));
        locator = next;
      }
      locator = add(locator, scale(previous, delta));
    }
  }
  while (locator.length > 1 && locator[0] === 0) locator.shift();
  const errors = locator.length - 1;
  if (2 * errors + f + SPARE > ecc) return null;

  // Where the errors are (Chien search)...
  const reversed = locator.slice().reverse();
  const found: number[] = [];
  for (let i = 0; i < n; i++) if (evaluate(reversed, alpha(i)) === 0) found.push(n - 1 - i);
  if (found.length !== errors) return null;

  // ...and what they are (Forney), for errors and erasures together.
  const errata = [...erasures, ...found];
  const X = errata.map((p) => alpha(n - 1 - p));
  let errataLocator = [1];
  for (const x of X) errataLocator = times(errataLocator, [x, 1]);
  const product = times([...syndromes].reverse().concat(0), errataLocator);
  const evaluator = product.slice(product.length - errataLocator.length);
  const out = msg.slice();
  for (let i = 0; i < X.length; i++) {
    const xInverse = inverse(X[i]);
    let derivative = 1;
    for (let j = 0; j < X.length; j++) if (j !== i) derivative = mul(derivative, 1 ^ mul(xInverse, X[j]));
    if (derivative === 0) return null;
    out[errata[i]] ^= div(mul(X[i], evaluate(evaluator, xInverse)), derivative);
  }
  return syndromes.every((_, i) => evaluate(out, alpha(i)) === 0) ? out : null;
}

// ---------------------------------------------------------------------------
// Where the bytes are in a QR code
// ---------------------------------------------------------------------------

/** Error correction levels by the two bits that stand for them in the format information. */
const LEVEL_BY_BITS: QRCodeErrorCorrectionLevel[] = ['M', 'L', 'H', 'Q'];

/** The 15-bit format information for a level and mask pattern, as printed. */
function formatBits(levelBits: number, mask: number): number {
  const data = (levelBits << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

/** Module positions (row, column) of format information bit i, in its two copies. */
function formatPositions(dim: number): [number, number][][] {
  const first: [number, number][] = [];
  const second: [number, number][] = [];
  for (let i = 0; i < 15; i++) {
    first.push(i <= 5 ? [i, 8] : i === 6 ? [7, 8] : i === 7 ? [8, 8] : i === 8 ? [8, 7] : [8, 14 - i]);
    second.push(i < 8 ? [8, dim - 1 - i] : [dim - 15 + i, 8]);
  }
  return [first, second];
}

/** The level and mask pattern whose format information is nearest to what was read, if near enough to trust. */
function readFormat(dark: Uint8Array, dim: number): { level: QRCodeErrorCorrectionLevel; mask: number } | null {
  let best: { level: QRCodeErrorCorrectionLevel; mask: number; distance: number } | null = null;
  for (const copy of formatPositions(dim)) {
    let read = 0;
    copy.forEach(([row, col], i) => (read |= dark[row * dim + col] << i));
    for (let bits = 0; bits < 4; bits++) {
      for (let mask = 0; mask < 8; mask++) {
        let x = read ^ formatBits(bits, mask);
        let distance = 0;
        for (; x; x &= x - 1) distance++;
        if (!best || distance < best.distance) best = { level: LEVEL_BY_BITS[bits], mask, distance };
      }
    }
  }
  // The format information is a BCH code that corrects up to 3 wrong bits.
  return best && best.distance <= 3 ? best : null;
}

const MASKS: ((row: number, col: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Data module indexes (row * dim + col) in the order the bits are placed: two columns at a time, zigzagging up and down. */
function dataOrder(reserved: Uint8Array, dim: number): number[] {
  const out: number[] = [];
  for (let right = dim - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < dim; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        const row = ((right + 1) & 2) === 0 ? dim - 1 - vert : vert;
        if (!reserved[row * dim + col]) out.push(row * dim + col);
      }
    }
  }
  return out;
}

/** For each block, the indexes of its bytes in the code's interleaved byte order. */
function blockLayout(total: number, blocks: number, ecc: number): number[][] {
  const short = blocks - (total % blocks);
  const shortLength = Math.floor(total / blocks);
  const layout = Array.from({ length: blocks }, () => [] as number[]);
  let k = 0;
  for (let i = 0; i <= shortLength; i++) {
    for (let b = 0; b < blocks; b++) {
      // Short blocks have one data byte fewer; long blocks hold it here.
      if (i === shortLength - ecc && b < short) continue;
      layout[b].push(k++);
    }
  }
  return layout;
}

/** A clean code of this version, level and mask, which supplies the parts every code has; cached as there are few. */
const templates = new Map<string, QRCode.QRCode>();
function template(version: number, level: QRCodeErrorCorrectionLevel, mask: number) {
  const key = `${version}${level}${mask}`;
  let code = templates.get(key);
  if (!code) {
    code = QRCode.create('0', { version, errorCorrectionLevel: level, maskPattern: mask as QRCode.QRCodeMaskPattern });
    templates.set(key, code);
  }
  return code;
}

/** Modules in a 4 × 4 patch of data modules that are all the same: never QR data (masking breaks such patches up), but a logo or the blank around one. */
function patches(dark: Uint8Array, reserved: Uint8Array, dim: number): Uint8Array {
  const out = new Uint8Array(dim * dim);
  for (let r = 0; r + 4 <= dim; r++) {
    for (let c = 0; c + 4 <= dim; c++) {
      const first = dark[r * dim + c];
      let same = true;
      for (let i = 0; i < 16 && same; i++) {
        const at = (r + (i >> 2)) * dim + c + (i & 3);
        same = !reserved[at] && dark[at] === first;
      }
      if (same) for (let i = 0; i < 16; i++) out[(r + (i >> 2)) * dim + c + (i & 3)] = 1;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Putting it together
// ---------------------------------------------------------------------------

/**
 * The modules (1 = dark, row by row) of the code with its error correction
 * done, or null when it cannot be repaired. `values` are the grey levels read
 * for each module and `threshold` divides dark from light. A mirrored code is
 * read as its transpose (the finders cannot tell the two apart), so that is
 * tried too.
 */
export function repairModules(values: Float32Array, threshold: number, dim: number): Uint8Array | null {
  const transpose = <T extends Float32Array | Uint8Array>(m: T): T => m.map((_, i) => m[(i % dim) * dim + Math.floor(i / dim)]) as T;
  const direct = repairUpright(values, threshold, dim);
  if (direct) return direct;
  const flipped = repairUpright(transpose(values), threshold, dim);
  return flipped && transpose(flipped);
}

function repairUpright(values: Float32Array, threshold: number, dim: number): Uint8Array | null {
  const dark = Uint8Array.from(values, (x) => (x < threshold ? 1 : 0));
  const format = readFormat(dark, dim);
  const version = (dim - 17) / 4;
  if (!format || !Number.isInteger(version) || version < 1 || version > 40) return null;
  const code = template(version, format.level, format.mask);
  const { reservedBit: reserved } = code.modules;
  const order = dataOrder(reserved, dim);
  const mask = MASKS[format.mask];
  const total = Math.floor(order.length / 8);

  // Bytes as read, and how much each is to be trusted.
  const suspect = patches(dark, reserved, dim);
  const bytes = new Array<number>(total).fill(0);
  const doubt = new Array<number>(total).fill(-Infinity);
  for (let k = 0; k < total * 8; k++) {
    const at = order[k];
    const bit = dark[at] ^ (mask(Math.floor(at / dim), at % dim) ? 1 : 0);
    bytes[k >> 3] |= bit << (7 - (k & 7));
    // A byte is as doubtful as its least clear module; one in a blank patch most of all.
    const clarity = suspect[at] ? -1 : Math.abs(values[at] - threshold);
    doubt[k >> 3] = Math.max(doubt[k >> 3], -clarity);
  }

  const blocks = getBlocksCount(version, code.errorCorrectionLevel);
  const ecc = getTotalCodewordsCount(version, code.errorCorrectionLevel) / blocks;
  const corrected = bytes.slice();
  for (const indexes of blockLayout(total, blocks, ecc)) {
    const block = indexes.map((k) => bytes[k]);
    const leastSure = indexes.map((k, i) => ({ i, doubt: doubt[k] })).sort((a, b) => b.doubt - a.doubt);
    let fixed: number[] | null = null;
    for (let f = 0; !fixed && f + SPARE <= ecc; f++) fixed = correctBlock(block, ecc, leastSure.slice(0, f).map((x) => x.i));
    if (!fixed) return null;
    indexes.forEach((k, i) => (corrected[k] = fixed[i]));
  }

  // The repaired bytes, placed and masked into a clean copy of the rest of the code.
  const out = Uint8Array.from(code.modules.data);
  order.forEach((at, k) => {
    const bit = k < total * 8 ? (corrected[k >> 3] >> (7 - (k & 7))) & 1 : 0;
    out[at] = bit ^ (mask(Math.floor(at / dim), at % dim) ? 1 : 0);
  });
  return out;
}
