/**
 * Reads QR codes from an image, trying harder step by step when the plain
 * read finds nothing:
 *
 *   1. standard      the decoder on the image as it is
 *   2. enhanced      the decoder on cleaned-up copies: light evened out,
 *                    contrast stretched, sharpened, resized, smoothed, and
 *                    a screen's pixel pattern smoothed away
 *   3. straightened  finder patterns located here, the code mapped through
 *                    a curved grid and redrawn flat (see straighten.ts), and
 *                    if need be its error correction done here, counting a
 *                    logo or unclear bytes as unknown (see repair.ts); last
 *                    from a sharpened copy (enlarged if small) for blurred
 *                    or tiny codes
 *
 * Everything runs in this page. The copies exist only while reading and are
 * dropped as soon as it finishes.
 */

import type { DecodedSymbol, DecodeOptions } from '@/lib/zxing';
import {
  boxBlur,
  capSize,
  flattenBackground,
  invert,
  resize,
  sharpen,
  smooth,
  stretchContrast,
  toGray,
  toRgba,
  type Gray,
  type Rgba,
} from './pixels';
import { straightenAttempts, type Pt } from './straighten';

export type ReadMethod = 'standard' | 'enhanced' | 'straightened';
export type ReadSymbol = DecodedSymbol & { method: ReadMethod };
export type Decoder = (image: Rgba, options?: DecodeOptions) => Promise<DecodedSymbol[]>;

export type ReadHooks = {
  /** Told when each harder step starts, in words for the person waiting. */
  onStep?: (step: string) => void;
  /** Return true to abandon the read, for example when a newer image was chosen. */
  cancelled?: () => boolean;
  /** Longest time, in milliseconds, spent straightening before giving up. */
  straightenBudget?: number;
  /** Told the codes found so far, while the rest of the image is still searched for more. */
  onFound?: (symbols: ReadSymbol[]) => void;
};

/**
 * After codes are found, further rounds look for others in the rest of the
 * image (see readQrCodes): at most this many, each straightening for at most
 * this long, as there may well be nothing more to find.
 */
const MORE_ROUNDS = 4;
const MORE_BUDGET = 2000;

/** Cleaned-up copies are made at most this large; bigger photos are scaled down. */
const ENHANCE_MAX_SIDE = 2000;
const STRAIGHTEN_MAX_SIDE = 1400;

export const STEP_ENHANCE = 'Evening out light and contrast';
export const STEP_STRAIGHTEN = 'Looking for a bent or distorted code';

/** Lets the page repaint (and the person cancel) between expensive steps. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function scaled(symbols: DecodedSymbol[], method: ReadMethod, scale: number): ReadSymbol[] {
  const s = (p: Pt) => ({ x: p.x / scale, y: p.y / scale });
  return symbols.map((symbol) => ({
    ...symbol,
    method,
    position: {
      topLeft: s(symbol.position.topLeft),
      topRight: s(symbol.position.topRight),
      bottomRight: s(symbol.position.bottomRight),
      bottomLeft: s(symbol.position.bottomLeft),
    },
  }));
}

/**
 * Every QR code in the image. A photo may hold several, and those the plain
 * read finds can hide one that needs the harder steps: so once codes are
 * found, they are painted over and the rest of the image is read again, until
 * a round finds nothing new.
 */
export async function readQrCodes(image: Rgba, decode: Decoder, hooks: ReadHooks = {}): Promise<ReadSymbol[]> {
  const { onFound, cancelled = () => false } = hooks;
  let found = await readOnce(image, decode, hooks);
  let rest: Rgba | null = null;
  for (let round = 0; found.length && round < MORE_ROUNDS && !cancelled(); round++) {
    onFound?.(found);
    // Copied field by field: a browser ImageData keeps its size on the prototype, which spreading drops.
    rest = paintOver(rest ?? { data: new Uint8ClampedArray(image.data), width: image.width, height: image.height }, found);
    const more = await readOnce(rest, decode, { cancelled, straightenBudget: MORE_BUDGET }, false);
    if (!more.length) break;
    found = [...found, ...more];
  }
  return cancelled() ? [] : found;
}

/** Paints these codes and a margin around them white, in place, so the next round looks only at the rest. */
function paintOver(image: Rgba, symbols: ReadSymbol[]): Rgba {
  const { data, width, height } = image;
  for (const { position: p } of symbols) {
    const corners = [p.topLeft, p.topRight, p.bottomRight, p.bottomLeft];
    const cx = corners.reduce((sum, q) => sum + q.x, 0) / 4;
    const cy = corners.reduce((sum, q) => sum + q.y, 0) / 4;
    // Grown by an eighth of the code's size on each side: its quiet zone, and some slack in the position.
    const quad = corners.map((q) => ({ x: cx + (q.x - cx) * 1.25, y: cy + (q.y - cy) * 1.25 }));
    const side = (a: Pt, b: Pt, x: number, y: number) => (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
    const x0 = Math.max(0, Math.floor(Math.min(...quad.map((q) => q.x))));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(...quad.map((q) => q.x))));
    const y0 = Math.max(0, Math.floor(Math.min(...quad.map((q) => q.y))));
    const y1 = Math.min(height - 1, Math.ceil(Math.max(...quad.map((q) => q.y))));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const signs = quad.map((q, i) => Math.sign(side(q, quad[(i + 1) % 4], x + 0.5, y + 0.5)));
        if (signs.every((sg) => sg >= 0) || signs.every((sg) => sg <= 0)) data.fill(255, (y * width + x) * 4, (y * width + x) * 4 + 4);
      }
    }
  }
  return image;
}

/** A copy with a white border `margin` pixels wide all round. */
function padded(gray: Gray, margin: number): Gray {
  const width = gray.width + 2 * margin;
  const data = new Uint8ClampedArray(width * (gray.height + 2 * margin)).fill(255);
  for (let y = 0; y < gray.height; y++) data.set(gray.data.subarray(y * gray.width, (y + 1) * gray.width), (y + margin) * width + margin);
  return { data, width, height: gray.height + 2 * margin };
}

/**
 * The first code or codes the steps below find, from the plain read to
 * straightening. `sharpened` adds a last, slow straightening pass for blurred
 * or tiny codes; left out when looking for more codes after the first.
 */
async function readOnce(image: Rgba, decode: Decoder, hooks: ReadHooks, sharpened = true): Promise<ReadSymbol[]> {
  const { onStep, cancelled = () => false, straightenBudget = 5000 } = hooks;

  const plain = await decode(image);
  if (plain.length || cancelled()) return scaled(plain, 'standard', 1);

  // 2. Cleaned-up copies. Built one at a time, only when the previous failed.
  onStep?.(STEP_ENHANCE);
  await pause();
  const { gray, scale } = capSize(toGray(image), ENHANCE_MAX_SIDE);
  let flat: Gray | null = null;
  const evened = () => (flat ??= stretchContrast(flattenBackground(gray)));
  const longest = Math.max(gray.width, gray.height);
  const copies: [() => Gray | null, DecodeOptions, number][] = [
    [() => gray, { binarizer: 'GlobalHistogram', rotate: false }, 1],
    [evened, { rotate: false }, 1],
    [evened, { rotate: false, denoise: true }, 1],
    [() => sharpen(evened()), { rotate: false }, 1],
    [() => boxBlur(evened(), 1), { rotate: false }, 1],
    [() => (Math.min(gray.width, gray.height) >= 400 ? resize(evened(), 0.5) : null), { rotate: false }, 0.5],
    [() => (longest <= 1000 ? resize(evened(), 2) : null), { rotate: false }, 2],
    // Photos of a screen: its pixel pattern smoothed away. From the image as it
    // is, since evening out would take a light-on-dark code's squares for paper.
    [() => smooth(gray, 2), { rotate: false }, 1],
    [() => smooth(gray, 4), { rotate: false }, 1],
  ];
  for (const [make, options, extra] of copies) {
    if (cancelled()) return [];
    const copy = make();
    if (!copy) continue;
    const found = await decode(toRgba(copy), options);
    if (found.length) return scaled(found, 'enhanced', scale * extra);
    await pause();
  }

  // 3. Straightening, on a smaller copy to keep it quick. Light-on-dark codes
  // are straightened from the negative, which shows them dark on light.
  if (cancelled()) return [];
  onStep?.(STEP_STRAIGHTEN);
  await pause();
  // On a thin white margin: a finder cut by the photo's edge then no longer
  // touches it, and is found as a dark square in a light ring open on that side.
  const small = capSize(evened(), STRAIGHTEN_MAX_SIDE);
  const margin = 8;
  const total = scale * small.scale;
  const deadline = Date.now() + straightenBudget;
  const stop = () => cancelled() || Date.now() > deadline;
  function* attempts() {
    for (const attempt of straightenAttempts(padded(small.gray, margin), stop)) yield { ...attempt, inverted: false, zoom: 1 };
    if (stop()) return;
    const negative = capSize(stretchContrast(flattenBackground(invert(gray))), STRAIGHTEN_MAX_SIDE).gray;
    for (const attempt of straightenAttempts(padded(negative, margin), stop)) yield { ...attempt, inverted: true, zoom: 1 };
    if (!sharpened || stop()) return;
    // Blurred or tiny codes: the light ring in each finder pattern shows again
    // once sharpened, and a code only a pixel or two per module once enlarged.
    const zoom = Math.max(small.gray.width, small.gray.height) < 400 ? 3 : 1;
    const crisp = zoom > 1 ? sharpen(resize(small.gray, zoom), 2, 2) : sharpen(small.gray, 1, 2);
    for (const attempt of straightenAttempts(padded(crisp, margin), stop)) yield { ...attempt, inverted: false, zoom };
  }
  let count = 0;
  for (const attempt of attempts()) {
    const found = await decode(attempt.image, { pure: true, quick: true, tryHarder: false, maxSymbols: 1 });
    if (found.length) {
      const [topLeft, topRight, bottomRight, bottomLeft] = attempt.corners.map((p) => ({ x: p.x - margin, y: p.y - margin }));
      const symbol = { ...found[0], isInverted: attempt.inverted, position: { topLeft, topRight, bottomRight, bottomLeft } };
      return scaled([symbol], 'straightened', total * attempt.zoom);
    }
    if (stop()) return [];
    if (++count % 40 === 0) await pause();
  }
  return [];
}
