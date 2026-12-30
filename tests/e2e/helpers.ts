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
