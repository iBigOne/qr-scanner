/**
 * Loading images the user picked, dropped or pasted, without uploading them.
 *
 * The file is decoded by the browser in this page. Every temporary reference
 * (ImageBitmap or object URL) is released by `release()`, which callers must
 * call as soon as they have what they need.
 */

export const ACCEPTED_IMAGE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/avif',
  'image/svg+xml',
];

export const ACCEPT_ATTRIBUTE = ACCEPTED_IMAGE_TYPES.join(',');

/** 40 megapixels: beyond this the browser may run out of memory decoding it. */
export const MAX_IMAGE_PIXELS = 40_000_000;
export const MAX_FILE_BYTES = 30 * 1024 * 1024;

export type LoadedImage = {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
};

export class ImageLoadError extends Error {}

export function checkImageFile(file: Blob & { name?: string }): string | null {
  const type = file.type;
  if (!type) {
    return 'This file has no recognisable type. Choose a PNG, JPEG, GIF, WebP, BMP, AVIF or SVG image.';
  }
  if (!ACCEPTED_IMAGE_TYPES.includes(type)) {
    return `This file type (${type}) isn’t supported. Choose a PNG, JPEG, GIF, WebP, BMP, AVIF or SVG image.`;
  }
  if (file.size > MAX_FILE_BYTES) {
    return `This image is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is ${MAX_FILE_BYTES / 1024 / 1024} MB.`;
  }
  return null;
}

/** Decodes an image file in the browser. Throws ImageLoadError with a readable message. */
export async function loadImage(file: Blob): Promise<LoadedImage> {
  if (file.type !== 'image/svg+xml' && typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return guardSize({
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      });
    } catch {
      // Fall through: some formats only decode through <img>.
    }
  }

  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.src = url;
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new ImageLoadError('The image could not be opened. It may be damaged, or in a format this browser can’t read.');
  }
  // The decoded image stays usable after the URL is revoked, so release it now.
  URL.revokeObjectURL(url);
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  if (!width || !height) {
    img.src = '';
    throw new ImageLoadError('The image has no size. SVG files need a width and height to be read.');
  }
  return guardSize({
    source: img,
    width,
    height,
    release: () => {
      img.src = '';
    },
  });
}

function guardSize(image: LoadedImage): LoadedImage {
  if (image.width * image.height > MAX_IMAGE_PIXELS) {
    image.release();
    throw new ImageLoadError(
      `The image is ${image.width} × ${image.height} pixels, which is too large to process in the browser. Crop or resize it first.`,
    );
  }
  return image;
}

/**
 * Draws an image to an offscreen canvas and returns its pixels, scaled down if
 * the longest side exceeds `maxSide`. The canvas is discarded afterwards.
 */
export function imageToPixels(image: LoadedImage, maxSide = 4096): ImageData {
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const w = Math.max(1, Math.round(image.width * scale));
  const h = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new ImageLoadError('This browser could not prepare the image for reading.');
  // White underneath, so transparent PNGs read as dark-on-light.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(image.source, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);
  canvas.width = 0;
  canvas.height = 0;
  return data;
}

/** Returns the first image file from a paste or drop, if any. */
export function imageFromDataTransfer(dt: DataTransfer | null): File | null {
  if (!dt) return null;
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) return f;
    }
  }
  return dt.files?.[0] ?? null;
}
