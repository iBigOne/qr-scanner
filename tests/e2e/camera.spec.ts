import { expect, test, type Page } from '@playwright/test';
import bwipjs from 'bwip-js/node';
import { qrPng, watchCsp, watchNetwork } from './helpers';

/**
 * The QR reader's camera. A test browser has no real camera, so these replace
 * the browser's camera with a canvas showing a picture (the same kind of
 * stream a webcam gives) before the page loads. What happens after the stream
 * starts is the app's own code: frames, decoding and results.
 */

/** Two cameras that both show `picture`, or a camera that fails with `failWith`. */
async function fakeCameras(
  page: Page,
  options: { picture?: string; failWith?: string; width?: number; height?: number; torch?: boolean },
) {
  await page.addInitScript(({ picture, failWith, width = 960, height = 540, torch }) => {
    const devices = [
      { deviceId: 'front', kind: 'videoinput', label: 'Front camera', groupId: 'g' },
      { deviceId: 'back', kind: 'videoinput', label: 'Back camera', groupId: 'g' },
    ];
    const calls: unknown[] = [];
    Object.assign(window, { cameraCalls: calls });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        enumerateDevices: async () => devices.map((d) => ({ ...d, toJSON: () => d })),
        getUserMedia: async (constraints: MediaStreamConstraints) => {
          calls.push(constraints);
          if (failWith) throw new DOMException('Fake camera refused', failWith);
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d')!;
          const img = new Image();
          img.src = picture!;
          await img.decode();
          const draw = () => {
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, (canvas.width - img.width) / 2, (canvas.height - img.height) / 2);
          };
          draw();
          const timer = setInterval(draw, 100);
          const stream = canvas.captureStream(10);
          draw();
          const track = stream.getVideoTracks()[0];
          const id = (constraints.video as { deviceId?: { exact: string } }).deviceId?.exact ?? 'back';
          track.getSettings = () => ({ deviceId: id, width: canvas.width, height: canvas.height });
          // An autofocus webcam: records what the page asks of it.
          track.getCapabilities = () => ({ focusMode: ['continuous', 'manual'], ...(torch && { torch }) }) as MediaTrackCapabilities;
          track.applyConstraints = async (c) => {
            Object.assign(window, { focusAsked: c });
          };
          const stop = track.stop.bind(track);
          track.stop = () => {
            clearInterval(timer);
            (window as unknown as { cameraStopped: number }).cameraStopped = ((window as unknown as { cameraStopped?: number }).cameraStopped ?? 0) + 1;
            stop();
          };
          return stream;
        },
      },
    });
  }, options);
}

/** A plain white picture: nothing to find, so the camera stays on. */
const BLANK = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');

/** A QR code and a Code 128 barcode side by side, as a data URL. */
async function qrAndBarcode(): Promise<string> {
  const qr = await qrPng('DEMO1-QR-42', { scale: 5 });
  const bar = await bwipjs.toBuffer({ bcid: 'code128', text: 'LX-778899', scale: 3, height: 18, paddingwidth: 10, paddingheight: 10, backgroundcolor: 'FFFFFF' });
  // Laid out by an SVG so no image library is needed here.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="300" style="background:#fff">
    <rect width="900" height="300" fill="#fff"/>
    <image href="data:image/png;base64,${qr.toString('base64')}" x="40" y="40" width="200" height="200"/>
    <image href="data:image/png;base64,${bar.toString('base64')}" x="360" y="80" />
  </svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

test.describe('QR reader camera', () => {
  test('reads a QR code and a barcode from the camera, then switches the camera off', async ({ page, baseURL }) => {
    const net = watchNetwork(page, baseURL!);
    const csp = watchCsp(page);
    await fakeCameras(page, { picture: await qrAndBarcode() });
    await page.goto('/');

    await page.getByTestId('reader-camera').click();
    // Asks for the back camera first, as a phone would want.
    const first = await page.evaluate(() => (window as unknown as { cameraCalls: MediaStreamConstraints[] }).cameraCalls[0]);
    expect(first.video).toEqual({ facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } });

    await expect(page.getByTestId('reader-summary')).toContainText('Camera: found 2 codes');
    await expect(page.getByTestId('reader-camera-view')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { cameraStopped?: number }).cameraStopped)).toBeGreaterThan(0);

    const results = page.getByTestId('reader-results');
    await expect(results).toContainText('DEMO1-QR-42');
    await expect(results).toContainText('LX-778899');
    await expect(results).toContainText('Code 128');
    await expect(page.getByTestId('reader-thumbnail')).toBeVisible();

    expect(net.violations).toEqual([]);
    expect(csp).toEqual([]);
  });

  test('lets the phone pick its back camera, with no camera menu, and Stop camera switches it off', async ({ page }) => {
    await fakeCameras(page, { picture: BLANK });
    await page.goto('/');
    await page.getByTestId('reader-camera').click();
    await expect(page.getByRole('button', { name: 'Stop camera' })).toBeVisible();

    await expect(page.getByRole('combobox')).toHaveCount(0);
    const last = await page.evaluate(() => (window as unknown as { cameraCalls: MediaStreamConstraints[] }).cameraCalls.at(-1));
    // The full-size picture from the back camera, asked to autofocus.
    expect(last?.video).toEqual({ facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } });
    expect(await page.evaluate(() => (window as unknown as { focusAsked: unknown }).focusAsked)).toEqual({
      advanced: [{ focusMode: 'continuous' }],
    });

    await page.getByTestId('reader-camera-close').click();
    await expect(page.getByTestId('reader-camera-view')).toHaveCount(0);
    await expect(page.getByTestId('reader-dropzone')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { cameraStopped?: number }).cameraStopped)).toBeGreaterThanOrEqual(1);
  });

  test('reads a small code in the middle of a large picture at full detail', async ({ page }) => {
    // 2 pixels per module: lost once the whole 2880 × 1620 picture is scaled down to 1280 wide.
    const qr = await qrPng('https://example.com/menu/table-12?lang=en&ref=qr-code-scan', { scale: 2 });
    await fakeCameras(page, { picture: `data:image/png;base64,${qr.toString('base64')}`, width: 2880, height: 1620 });
    await page.goto('/');
    await page.getByTestId('reader-camera').click();
    await expect(page.getByTestId('reader-results')).toContainText('table-12');
  });

  test('offers the light on the picture where the camera has one', async ({ page }) => {
    await fakeCameras(page, { picture: BLANK, torch: true });
    await page.goto('/');
    await page.getByTestId('reader-camera').click();
    const light = page.getByRole('button', { name: 'Light' });
    await expect(light).toHaveAttribute('aria-pressed', 'false');
    // Drawn over the camera picture, not in the row of buttons below it.
    const [box, picture] = await Promise.all([light.boundingBox(), page.getByLabel('Camera picture').boundingBox()]);
    expect(box!.y).toBeLessThan(picture!.y + picture!.height / 2);
    await light.click();
    await expect(light).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => (window as unknown as { focusAsked: unknown }).focusAsked)).toEqual({
      advanced: [{ torch: true }],
    });
  });

  test('stops decoding while the tab is hidden, and restarts the picture on return', async ({ page }) => {
    await page.addInitScript(() => {
      let hidden = false;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      const w = window as unknown as { setHidden: (h: boolean) => void; reads: number; plays: number };
      w.reads = 0;
      w.plays = 0;
      w.setHidden = (h) => {
        hidden = h;
        document.dispatchEvent(new Event('visibilitychange'));
      };
      const read = CanvasRenderingContext2D.prototype.getImageData;
      CanvasRenderingContext2D.prototype.getImageData = function (...args) {
        w.reads++;
        return read.apply(this, args);
      };
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        w.plays++;
        return play.call(this);
      };
    });
    await fakeCameras(page, { picture: BLANK });
    await page.goto('/');
    await page.getByTestId('reader-camera').click();
    const count = (key: 'reads' | 'plays') => page.evaluate((k) => (window as unknown as Record<string, number>)[k], key);
    await expect.poll(() => count('reads')).toBeGreaterThan(2);

    await page.evaluate(() => (window as unknown as { setHidden: (h: boolean) => void }).setHidden(true));
    await page.waitForTimeout(300);
    const hiddenReads = await count('reads');
    await page.waitForTimeout(800);
    expect(await count('reads')).toBe(hiddenReads);

    const plays = await count('plays');
    await page.evaluate(() => (window as unknown as { setHidden: (h: boolean) => void }).setHidden(false));
    expect(await count('plays')).toBe(plays + 1);
    await expect.poll(() => count('reads')).toBeGreaterThan(hiddenReads);
  });

  test('suggests what to try when nothing is read for 10 seconds', async ({ page }) => {
    await page.clock.install();
    await fakeCameras(page, { picture: BLANK });
    await page.goto('/');
    await page.getByTestId('reader-camera').click();
    await expect(page.getByRole('button', { name: 'Stop camera' })).toBeVisible();
    await page.clock.fastForward(9_000);
    await expect(page.getByTestId('reader-camera-hint')).toHaveCount(0);
    await page.clock.fastForward(2_000);
    await expect(page.getByTestId('reader-camera-hint')).toContainText('Hold the code further away');
  });

  test('explains a blocked camera in plain words', async ({ page }) => {
    await fakeCameras(page, { failWith: 'NotAllowedError' });
    await page.goto('/');
    await page.getByTestId('reader-camera').click();
    await expect(page.getByTestId('reader-camera-problem')).toContainText('not allowed to use the camera');
    await page.getByTestId('reader-camera-close').click();
    await expect(page.getByTestId('reader-dropzone')).toBeVisible();
  });

  test('the page lets this site, and only this site, use the camera', async ({ request }) => {
    const res = await request.get('/');
    expect(res.headers()['permissions-policy']).toContain('camera=(self)');
    expect(res.headers()['permissions-policy']).toContain('microphone=()');
  });
});
