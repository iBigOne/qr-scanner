import { expect, type Page, type Request } from '@playwright/test';
import QRCode from 'qrcode';
import { PNG } from 'pngjs';
import { renderScene } from '../support/scenes';

/**
 * Shared helpers for the browser tests.
 */

// ---------------------------------------------------------------------------
// Privacy: watch every request the page makes
// ---------------------------------------------------------------------------

export type NetworkLog = { requests: Request[]; violations: string[] };

/**
 * Records every request. A request counts as a violation if it goes to another
 * origin, or carries a body (anything other than a plain GET/HEAD).
 * Development-only traffic (hot reload) is same-origin GET and so allowed.
 */
export function watchNetwork(page: Page, baseURL: string): NetworkLog {
  const log: NetworkLog = { requests: [], violations: [] };
  const origin = new URL(baseURL).origin;
  page.on('request', (req) => {
    log.requests.push(req);
    const url = req.url();
    if (url.startsWith('data:') || url.startsWith('blob:')) return;
    const reqOrigin = new URL(url).origin;
    if (reqOrigin !== origin) log.violations.push(`third-party request: ${req.method()} ${url}`);
    if (!['GET', 'HEAD'].includes(req.method())) log.violations.push(`request with a body: ${req.method()} ${url}`);
    if (req.postDataBuffer()?.length) log.violations.push(`request body sent: ${req.method()} ${url}`);
  });
  return log;
}

/** Collects Content-Security-Policy violations reported to the console. */
export function watchCsp(page: Page): string[] {
  const violations: string[] = [];
  page.on('console', (msg) => {
    const text = msg.text();
    if (/Content Security Policy|Refused to (connect|load|execute)/i.test(text)) violations.push(text);
  });
  return violations;
}

/**
 * Counts object URLs created and revoked, so tests can check that temporary
 * image references are released. Must be called before page.goto().
 */
export async function trackObjectUrls(page: Page) {
  await page.addInitScript(() => {
    const created = new Set<string>();
    const revoked = new Set<string>();
    const origCreate = URL.createObjectURL.bind(URL);
    const origRevoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      const url = origCreate(obj);
      created.add(url);
      return url;
    };
    URL.revokeObjectURL = (url: string) => {
      revoked.add(url);
      origRevoke(url);
    };
    (window as unknown as { __objectUrls: () => { created: number; revoked: number; live: number } }).__objectUrls =
      () => ({
        created: created.size,
        revoked: revoked.size,
        live: [...created].filter((u) => !revoked.has(u)).length,
      });
  });
}

export async function objectUrlStats(page: Page) {
  return page.evaluate(() =>
    (window as unknown as { __objectUrls: () => { created: number; revoked: number; live: number } }).__objectUrls(),
  );
}

// ---------------------------------------------------------------------------
// Test images
// ---------------------------------------------------------------------------

export async function qrPng(text: string, options: { scale?: number; margin?: number } = {}): Promise<Buffer> {
  return QRCode.toBuffer(text, {
    type: 'png',
    errorCorrectionLevel: 'M',
    scale: options.scale ?? 6,
    margin: options.margin ?? 4,
  });
}

/**
 * A camera-sized JPEG, made by the browser in `page`: a busy background with
 * one QR code of `size` pixels drawn into it. With `orientation`, an EXIF
 * block says how to turn it upright, as phone photos do (6: a quarter turn clockwise).
 */
export async function photoJpeg(
  page: Page,
  text: string,
  { width, height, size, orientation }: { width: number; height: number; size: number; orientation?: number },
): Promise<Buffer> {
  const qr = (await qrPng(text, { scale: 4 })).toString('base64');
  const base64 = await page.evaluate(
    async ({ width, height, size, qr }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${qr}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      const gradient = ctx.createLinearGradient(0, 0, width, height);
      gradient.addColorStop(0, '#6a5a4a');
      gradient.addColorStop(1, '#c8c0b0');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);
      for (let i = 0; i < 4000; i++) {
        ctx.fillStyle = `rgba(${(i * 37) % 255},${(i * 91) % 255},${(i * 53) % 255},0.3)`;
        ctx.fillRect((i * 7919) % width, (i * 104729) % height, 40 + (i % 90), 40 + (i % 70));
      }
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, width * 0.6, height * 0.3, size, size);
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9));
      canvas.width = canvas.height = 0;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(binary);
    },
    { width, height, size, qr },
  );
  const jpeg = Buffer.from(base64, 'base64');
  if (!orientation) return jpeg;
  // APP1 "Exif": a big-endian TIFF header and one IFD entry, Orientation (0x0112) = orientation.
  const tiff = Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 0xff]), body]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

/** One PNG with several QR codes side by side. */
export async function multiQrPng(texts: string[]): Promise<Buffer> {
  const images = await Promise.all(texts.map((t) => qrPng(t).then((b) => PNG.sync.read(b))));
  const gap = 40;
  const width = images.reduce((w, img) => w + img.width, 0) + gap * (images.length + 1);
  const height = Math.max(...images.map((i) => i.height)) + gap * 2;
  const out = new PNG({ width, height });
  out.data.fill(255);
  let x = gap;
  for (const img of images) {
    PNG.bitblt(img, out, 0, 0, img.width, img.height, x, gap);
    x += img.width + gap;
  }
  return PNG.sync.write(out);
}

/** A synthetic photo of a code in poor condition (see tests/support/scenes.ts) as a PNG. */
export function scenePng(...args: Parameters<typeof renderScene>): Buffer {
  const image = renderScene(...args);
  const png = new PNG({ width: image.width, height: image.height });
  png.data = Buffer.from(image.data);
  return PNG.sync.write(png);
}

export function blankPng(width = 200, height = 200): Buffer {
  const png = new PNG({ width, height });
  png.data.fill(255);
  return PNG.sync.write(png);
}

// ---------------------------------------------------------------------------
// Layout and clipboard
// ---------------------------------------------------------------------------

/** Asserts the page does not scroll sideways at the current viewport. */
export async function expectNoHorizontalScroll(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, 'page should not scroll horizontally').toBeLessThanOrEqual(clientWidth + 1);
}

export async function readClipboardText(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

export async function grantClipboard(page: Page) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
}
