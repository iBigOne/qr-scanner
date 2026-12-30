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

/**
 * 64 megapixels: phone cameras go up to 48–50. The size is checked before the
 * image is decoded, as decoding a bigger one may run a phone out of memory.
 */
export const MAX_IMAGE_PIXELS = 64_000_000;
export const MAX_FILE_BYTES = 30 * 1024 * 1024;

/** Longest side, in pixels, of the copy the reader works on. */
export const READ_MAX_SIDE = 4096;

/** iPhone photos. The photo picker converts them to JPEG; from Files they arrive as they are, and Safari 17+ can open them. */
const HEIC_TYPES = ['image/heic', 'image/heif'];
const isHeic = (file: Blob & { name?: string }) => HEIC_TYPES.includes(file.type) || /\.hei[cf]$/i.test(file.name ?? '');

export type LoadedImage = {
  source: CanvasImageSource;
  /** Size of the image itself, upright. `source` may be smaller. */
  width: number;
  height: number;
  release: () => void;
};

export class ImageLoadError extends Error {}

export function checkImageFile(file: Blob & { name?: string }): string | null {
  const type = file.type;
  if (!type && !isHeic(file)) {
    return 'This file has no recognisable type. Choose a PNG, JPEG, GIF, WebP, BMP, AVIF or SVG image.';
  }
  if (!ACCEPTED_IMAGE_TYPES.includes(type) && !isHeic(file)) {
    return `This file type (${type}) isn’t supported. Choose a PNG, JPEG, GIF, WebP, BMP, AVIF or SVG image.`;
  }
  if (file.size > MAX_FILE_BYTES) {
    return `This image is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is ${MAX_FILE_BYTES / 1024 / 1024} MB.`;
  }
  return null;
}

/**
 * Decodes an image file in the browser. Throws ImageLoadError with a readable
 * message. The size is read first, without decoding, so an image too large is
 * refused before it takes up memory, and a large photo is decoded straight to
 * the size the reader uses instead of at full size.
 */
export async function loadImage(file: Blob & { name?: string }): Promise<LoadedImage> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  const release = () => {
    img.src = '';
    URL.revokeObjectURL(url);
  };
  try {
    // Waits for the header only: browsers decode an <img> when it is drawn.
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
  } catch {
    release();
    throw new ImageLoadError(
      isHeic(file)
        ? 'This browser can’t open HEIC photos. Pick the photo from your photo library rather than Files (iPhone then converts it to JPEG), or use a screenshot of it.'
        : 'The image could not be opened. It may be damaged, or in a format this browser can’t read.',
    );
  }
  // Upright size: browsers apply the photo's EXIF orientation to <img>.
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  if (!width || !height) {
    release();
    throw new ImageLoadError('The image has no size. SVG files need a width and height to be read.');
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    release();
    throw new ImageLoadError(
      `The image is ${width} × ${height} pixels, which is too large to process in the browser. Crop or resize it first.`,
    );
  }

  if (file.type !== 'image/svg+xml' && typeof createImageBitmap === 'function') {
    const scale = Math.min(1, READ_MAX_SIDE / Math.max(width, height));
    try {
      // Only the width is given: browsers that size before turning the photo upright still keep its shape.
      const bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
        ...(scale < 1 && { resizeWidth: Math.round(width * scale) }),
      });
      release();
      return { source: bitmap, width, height, release: () => bitmap.close() };
    } catch {
      // Fall through: some formats only decode through <img>.
    }
  }

  try {
    await img.decode();
  } catch {
    release();
    throw new ImageLoadError('The image could not be opened. It may be damaged, or in a format this browser can’t read.');
  }
  return { source: img, width, height, release };
}

/**
 * Draws an image to an offscreen canvas and returns its pixels, scaled down if
 * the longest side exceeds `maxSide`. The canvas is discarded afterwards.
 */
export function imageToPixels(image: LoadedImage, maxSide = READ_MAX_SIDE): ImageData {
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
