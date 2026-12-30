/**
 * Greyscale image helpers for the QR reader's harder attempts: evening out
 * uneven light, stretching contrast, sharpening and resizing.
 *
 * Plain functions on plain arrays, so they work (and are tested) without a
 * browser. Nothing here keeps a copy of the image.
 */

export type Rgba = { data: Uint8ClampedArray; width: number; height: number };
export type Gray = { data: Uint8ClampedArray; width: number; height: number };

export function toGray(image: Rgba): Gray {
  const { data, width, height } = image;
  const out = new Uint8ClampedArray(width * height);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    out[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
  }
  return { data: out, width, height };
}

export function toRgba(gray: Gray): Rgba {
  const out = new Uint8ClampedArray(gray.width * gray.height * 4);
  for (let i = 0, j = 0; i < gray.data.length; i++, j += 4) {
    out[j] = out[j + 1] = out[j + 2] = gray.data[i];
    out[j + 3] = 255;
  }
  return { data: out, width: gray.width, height: gray.height };
}

/**
 * Summed-area table: the sum of every rectangle in constant time. Uint32 is
 * enough for 16 million pixels of 255; callers keep images well below that.
 */
export function integral(values: ArrayLike<number>, width: number, height: number): Uint32Array {
  const w1 = width + 1;
  const sat = new Uint32Array(w1 * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += values[y * width + x];
      sat[(y + 1) * w1 + x + 1] = sat[y * w1 + x + 1] + row;
    }
  }
  return sat;
}

/** Sum over the rectangle [x0, x1) × [y0, y1), clipped to the image. */
export function rectSum(sat: Uint32Array, width: number, height: number, x0: number, y0: number, x1: number, y1: number) {
  const w1 = width + 1;
  const a = Math.max(0, Math.min(width, x0));
  const b = Math.max(0, Math.min(width, x1));
  const c = Math.max(0, Math.min(height, y0));
  const d = Math.max(0, Math.min(height, y1));
  return sat[d * w1 + b] - sat[c * w1 + b] - sat[d * w1 + a] + sat[c * w1 + a];
}

/** Mean of each (2r+1)² neighbourhood, clipped at the edges. */
export function boxBlur(gray: Gray, r: number): Gray {
  const { width, height } = gray;
  const sat = integral(gray.data, width, height);
  const out = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height, y + r + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width, x + r + 1);
      out[y * width + x] = rectSum(sat, width, height, x0, y0, x1, y1) / ((x1 - x0) * (y1 - y0));
    }
  }
  return { data: out, width, height };
}

/**
 * Close to a Gaussian blur: three box blurs in a row. Unlike one box blur it
 * removes fine repeating stripes completely, such as the pattern a camera
 * picks up from a screen's pixels (moiré).
 */
export function smooth(gray: Gray, r: number): Gray {
  return boxBlur(boxBlur(boxBlur(gray, r), r), r);
}

/**
 * Brightest value in each (2r+1)² neighbourhood (a greyscale dilation), using
 * the van Herk / Gil-Werman method so the cost does not grow with r.
 */
export function maxFilter(gray: Gray, r: number): Gray {
  const { width, height } = gray;
  const rows = new Uint8ClampedArray(width * height);
  const line = new Uint8ClampedArray(Math.max(width, height));
  const out = new Uint8ClampedArray(Math.max(width, height));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) line[x] = gray.data[y * width + x];
    slidingMax(line, width, r, out);
    rows.set(out.subarray(0, width), y * width);
  }
  const result = new Uint8ClampedArray(width * height);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) line[y] = rows[y * width + x];
    slidingMax(line, height, r, out);
    for (let y = 0; y < height; y++) result[y * width + x] = out[y];
  }
  return { data: result, width, height };
}

/** The negative: light becomes dark and dark light. */
export function invert(gray: Gray): Gray {
  return { ...gray, data: Uint8ClampedArray.from(gray.data, (v) => 255 - v) };
}

/** Darkest value in each (2r+1)² neighbourhood (a greyscale erosion). */
export function minFilter(gray: Gray, r: number): Gray {
  return invert(maxFilter(invert(gray), r));
}

function slidingMax(line: Uint8ClampedArray, n: number, r: number, out: Uint8ClampedArray) {
  const k = 2 * r + 1;
  const g = new Uint8ClampedArray(n);
  const h = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) g[i] = i % k === 0 ? line[i] : Math.max(g[i - 1], line[i]);
  for (let i = n - 1; i >= 0; i--) h[i] = i === n - 1 || (i + 1) % k === 0 ? line[i] : Math.max(h[i + 1], line[i]);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - r);
    const hi = Math.min(n - 1, i + r);
    out[i] = Math.max(h[lo], g[hi]);
  }
}

/**
 * Evens out shadows, gradients and tinted paper: estimates the brightness of
 * the paper around every pixel and divides by it, so print becomes dark on an
 * evenly white page. The estimate is a greyscale closing (print removed by
 * taking the brightest nearby value, then shrunk back), which keeps the sharp
 * edge of a shadow where a plain blur would smear it across the code.
 */
export function flattenBackground(gray: Gray, r = Math.max(8, Math.round(Math.max(gray.width, gray.height) / 24))): Gray {
  const background = boxBlur(minFilter(maxFilter(gray, r), r), Math.max(1, Math.round(r / 4)));
  const out = new Uint8ClampedArray(gray.data.length);
  for (let i = 0; i < out.length; i++) {
    out[i] = (255 * gray.data[i]) / Math.max(16, background.data[i]);
  }
  return { data: out, width: gray.width, height: gray.height };
}

/** Maps the darkest `low` and brightest `high` fractions of pixels to black and white. */
export function stretchContrast(gray: Gray, low = 0.01, high = 0.99): Gray {
  const histogram = new Uint32Array(256);
  for (const v of gray.data) histogram[v]++;
  const n = gray.data.length;
  const percentile = (p: number) => {
    let count = 0;
    for (let v = 0; v < 256; v++) {
      count += histogram[v];
      if (count >= p * n) return v;
    }
    return 255;
  };
  const lo = percentile(low);
  const hi = percentile(high);
  if (hi - lo < 2) return gray;
  const out = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) out[i] = ((gray.data[i] - lo) * 255) / (hi - lo);
  return { data: out, width: gray.width, height: gray.height };
}

/** Unsharp mask: adds back the difference from a blurred copy. */
export function sharpen(gray: Gray, r = 1, amount = 1): Gray {
  const blurred = boxBlur(gray, r);
  const out = new Uint8ClampedArray(gray.data.length);
  for (let i = 0; i < out.length; i++) out[i] = gray.data[i] + amount * (gray.data[i] - blurred.data[i]);
  return { data: out, width: gray.width, height: gray.height };
}

/** Resizes by averaging (when shrinking) or bilinear interpolation (when enlarging). */
export function resize(gray: Gray, scale: number): Gray {
  const { width, height } = gray;
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const out = new Uint8ClampedArray(w * h);
  if (scale < 1) {
    const sat = integral(gray.data, width, height);
    for (let y = 0; y < h; y++) {
      const y0 = Math.floor(y / scale);
      const y1 = Math.max(y0 + 1, Math.floor((y + 1) / scale));
      for (let x = 0; x < w; x++) {
        const x0 = Math.floor(x / scale);
        const x1 = Math.max(x0 + 1, Math.floor((x + 1) / scale));
        out[y * w + x] = rectSum(sat, width, height, x0, y0, x1, y1) / ((Math.min(x1, width) - x0) * (Math.min(y1, height) - y0));
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) out[y * w + x] = bilinear(gray, (x + 0.5) / scale - 0.5, (y + 0.5) / scale - 0.5);
    }
  }
  return { data: out, width: w, height: h };
}

/** Shrinks the image so its longer side is at most `maxSide`; returns the scale used. */
export function capSize(gray: Gray, maxSide: number): { gray: Gray; scale: number } {
  const longest = Math.max(gray.width, gray.height);
  if (longest <= maxSide) return { gray, scale: 1 };
  const scale = maxSide / longest;
  return { gray: resize(gray, scale), scale };
}

/** Grey value at a fractional position, clamped to the image. */
export function bilinear(gray: Gray, x: number, y: number): number {
  const { width, height, data } = gray;
  const cx = Math.max(0, Math.min(width - 1, x));
  const cy = Math.max(0, Math.min(height - 1, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const top = data[y0 * width + x0] * (1 - fx) + data[y0 * width + x1] * fx;
  const bottom = data[y1 * width + x0] * (1 - fx) + data[y1 * width + x1] * fx;
  return top * (1 - fy) + bottom * fy;
}
