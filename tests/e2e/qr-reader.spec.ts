import { expect, test, type Page } from '@playwright/test';
import {
  blankPng,
  grantClipboard,
  multiQrPng,
  objectUrlStats,
  photoJpeg,
  qrPng,
  readClipboardText,
  scenePng,
  trackObjectUrls,
  watchCsp,
  watchNetwork,
} from './helpers';
import { bent, flat } from '../support/scenes';

const TRICKY = 'Pris: 120 kr​\r\nLinje 2 – blåbær\t';

async function upload(page: Page, buffer: Buffer, name = 'code.png', mimeType = 'image/png') {
  await page.getByTestId('reader-file-input').setInputFiles({ name, mimeType, buffer });
}

test.describe('QR reader', () => {
  test('decodes exactly, including hidden characters, CRLF and raw bytes', async ({ page }) => {
    await page.goto('/');
    await upload(page, await qrPng(TRICKY));

    const card = page.getByTestId('reader-result-1');
    await expect(card).toBeVisible();
    await expect(page.getByTestId('reader-summary')).toContainText('found 1 QR code');
    await expect(card.getByTestId('reader-result-1-meta')).toContainText('Error correction M');

    // Plain view holds the exact text (CRLF included), as text, never as a link.
    const plain = card.getByTestId('reader-result-1-inspector-plain');
    expect(await plain.textContent()).toBe(TRICKY);
    await expect(card.locator('a')).toHaveCount(0);

    // Inspection mode marks every hidden character.
    await card.getByTestId('reader-result-1-inspector-toggle').check({ force: true });
    const view = card.getByTestId('reader-result-1-inspector-view');
    for (const marker of ['[NBSP]', '[U+200B]', '[CR]', '[LF]', '[TAB]', '[SPACE]']) await expect(view).toContainText(marker);

    // Click a marker to inspect it.
    await view.getByText('[U+200B]').click();
    const details = card.getByTestId('reader-result-1-inspector-details');
    await expect(details).toContainText('ZERO WIDTH SPACE');
    await expect(details).toContainText('E2 80 8B');

    // Raw payload bytes are shown separately and match the UTF-8 of the text.
    await card.getByTestId('reader-result-1-inspector-hex-toggle').check({ force: true });
    await expect(card.getByTestId('reader-result-1-inspector-raw-hex')).toContainText('Raw QR payload bytes');
    await expect(card).toContainText('identical to the UTF-8 encoding');
  });

  test('copy original puts the exact text on the clipboard', async ({ page }) => {
    await grantClipboard(page);
    await page.goto('/');
    // No line breaks here: on Windows the system clipboard itself turns every
    // line break into CRLF, whatever the page writes.
    const text = ' Line one two​\tend ';
    await upload(page, await qrPng(text));
    await page.getByTestId('reader-result-1-inspector-copy-original').click();
    await expect(page.getByTestId('toast').first()).toContainText('Copied the text');
    expect(await readClipboardText(page)).toBe(text);

    await page.getByTestId('reader-result-1-inspector-copy-escaped').click();
    expect(await readClipboardText(page)).toBe(' Line one\\u{00A0}two\\u{200B}\\tend ');
  });

  test('warns about web addresses without opening them', async ({ page }) => {
    await page.goto('/');
    const popup = page.waitForEvent('popup', { timeout: 1500 }).catch(() => null);
    await upload(page, await qrPng('https://example.com/should-not-open'));
    await expect(page.getByTestId('reader-result-1-link-note')).toContainText('has not been opened');
    expect(await popup).toBeNull();
    await expect(page).toHaveURL(/\/$/);
  });

  test('reads several codes in one image, in reading order', async ({ page }) => {
    await page.goto('/');
    await upload(page, await multiQrPng(['first code', 'second code']));
    await expect(page.getByTestId('reader-summary')).toContainText('found 2 QR codes');
    await expect(page.getByTestId('reader-summary')).toContainText('top to bottom, then left to right');
    await expect(page.getByTestId('reader-result-1-inspector-plain')).toHaveText('first code');
    await expect(page.getByTestId('reader-result-2-inspector-plain')).toHaveText('second code');
  });

  test('explains images without a code, and unsupported files', async ({ page }) => {
    await page.goto('/');
    await upload(page, blankPng());
    await expect(page.getByTestId('reader-no-code')).toContainText('No readable QR code found');
    await expect(page.getByTestId('reader-no-code')).toContainText('Lay bent or crumpled paper flat');

    await upload(page, Buffer.from('just some text'), 'notes.txt', 'text/plain');
    await expect(page.getByTestId('reader-error')).toContainText('isn’t supported');
    await expect(page.getByTestId('reader-results')).toHaveCount(0);

    await upload(page, Buffer.from('not really a png'), 'broken.png', 'image/png');
    await expect(page.getByTestId('reader-error')).toContainText('could not be opened');
  });

  test('reads codes in poor condition, and says how', async ({ page, baseURL }) => {
    const net = watchNetwork(page, baseURL!);
    await page.goto('/');

    // Faded print on grey paper.
    await upload(
      page,
      scenePng('FADED-0001', 'L', { width: 420, height: 420, place: flat(90, 90, 240, 0.3), ink: 175, paper: 200, noise: 14 }),
    );
    const faded = page.getByTestId('reader-result-1');
    await expect(faded).toBeVisible();
    expect(await faded.getByTestId('reader-result-1-inspector-plain').textContent()).toBe('FADED-0001');
    await expect(faded.getByTestId('reader-result-1-method')).toContainText('evening out the light');

    // Bent paper, photographed through the back of the sheet, with lines across it.
    await upload(
      page,
      scenePng('290D2158G012', 'L', {
        width: 600,
        height: 520,
        place: bent(110, 60, 380, 40, 0.3),
        mirror: true,
        ink: 70,
        paper: 190,
        light: (x) => (x < 300 ? 0.6 : 1),
        lines: { x: [250, 420], y: [180, 330], width: 3, shade: 0.7 },
        noise: 10,
      }),
    );
    const bentCode = page.getByTestId('reader-result-1');
    await expect(bentCode.getByTestId('reader-result-1-method')).toContainText('straightening', { timeout: 20_000 });
    expect(await bentCode.getByTestId('reader-result-1-inspector-plain').textContent()).toBe('290D2158G012');
    await expect(bentCode.getByTestId('reader-result-1-meta')).toContainText('Mirrored');
    await expect(page.getByTestId('reader-thumbnail')).toBeVisible();

    // The clean-up and straightening run in the page: nothing is sent anywhere.
    expect(net.violations).toEqual([]);
  });

  test('reads phone-sized photos, 12 and 48 megapixels, without freezing the page', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { longTasks: number[] };
      w.longTasks = [];
      new PerformanceObserver((list) => list.getEntries().forEach((e) => w.longTasks.push(e.duration))).observe({ type: 'longtask' });
    });
    await page.goto('/');
    for (const [width, height, size] of [
      [4032, 3024, 200],
      [8064, 6048, 300],
    ]) {
      const photo = await photoJpeg(page, `PHOTO-${width}`, { width, height, size });
      await page.evaluate(() => ((window as unknown as { longTasks: number[] }).longTasks = []));
      await upload(page, photo, 'IMG_0001.jpg', 'image/jpeg');
      await expect(page.getByTestId('reader-result-1-inspector-plain')).toHaveText(`PHOTO-${width}`);
      await expect(page.getByText(`${width} × ${height} px`)).toBeVisible();
      await expect(page.getByTestId('reader-more')).toHaveCount(0, { timeout: 30_000 });
      // The reading runs in a worker: the page itself is never busy for long.
      const longest = Math.max(0, ...(await page.evaluate(() => (window as unknown as { longTasks: number[] }).longTasks)));
      expect(longest, 'longest time the page was blocked, in ms').toBeLessThan(1500);
    }
  });

  test('turns photos upright from their EXIF orientation', async ({ page }) => {
    await page.goto('/');
    // Stored sideways, 800 × 600; the EXIF block says to turn it a quarter: 600 × 800 upright.
    await upload(page, await photoJpeg(page, 'UPRIGHT-1', { width: 800, height: 600, size: 160, orientation: 6 }), 'IMG_0002.jpg', 'image/jpeg');
    await expect(page.getByTestId('reader-result-1-inspector-plain')).toHaveText('UPRIGHT-1');
    await expect(page.getByText('600 × 800 px')).toBeVisible();
    const thumb = await page.getByTestId('reader-thumbnail').evaluate((c: HTMLCanvasElement) => [c.width, c.height]);
    expect(thumb[0]).toBeLessThan(thumb[1]);
  });

  test('says what to do with a HEIC photo this browser cannot open', async ({ page }) => {
    await page.goto('/');
    await upload(page, Buffer.from('not a real heic photo'), 'IMG_0003.HEIC', 'image/heic');
    await expect(page.getByTestId('reader-error')).toContainText('can’t open HEIC photos');
    // Some systems give HEIC files no type at all: the name says what it is.
    await upload(page, Buffer.from('not a real heic photo'), 'IMG_0004.heic', '');
    await expect(page.getByTestId('reader-error')).toContainText('can’t open HEIC photos');
  });

  test('a new image stops the reading of the one before', async ({ page }) => {
    await page.goto('/');
    // No code: the reader tries every harder step on it, which takes a while.
    await upload(page, blankPng(1200, 900));
    await expect(page.getByTestId('reader-step')).toBeVisible();
    await upload(page, await qrPng('SECOND-IMAGE'));
    await expect(page.getByTestId('reader-result-1-inspector-plain')).toHaveText('SECOND-IMAGE');
    await expect(page.getByTestId('reader-more')).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId('reader-no-code')).toHaveCount(0);
    await expect(page.getByTestId('reader-results').locator('li')).toHaveCount(1);
  });

  test('accepts a pasted image and a dropped image', async ({ page }) => {
    await page.goto('/');
    const pasted = (await qrPng('from the clipboard')).toString('base64');
    // Retry until the page has finished hydrating and is listening for paste.
    await expect(async () => {
      await page.evaluate(async (b64) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], 'paste.png', { type: 'image/png' }));
        document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      }, pasted);
      await expect(page.getByTestId('reader-result-1-inspector-plain')).toHaveText('from the clipboard', { timeout: 3000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByTestId('reader-summary')).toContainText('Pasted image');

    const dropped = (await qrPng('dropped in')).toString('base64');
    await page.getByTestId('reader-dropzone').evaluate(async (el, b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'drop.png', { type: 'image/png' }));
      el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, dropped);
    // A new image replaces the previous results.
    await expect(page.getByTestId('reader-result-1-inspector-plain')).toHaveText('dropped in');
    await expect(page.getByTestId('reader-summary')).toContainText('Dropped image');
  });

  test('the drop zone works from the keyboard', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('reader-dropzone').focus();
    const chooser = page.waitForEvent('filechooser');
    await page.keyboard.press('Enter');
    const fc = await chooser;
    await fc.setFiles({ name: 'k.png', mimeType: 'image/png', buffer: await qrPng('keyboard') });
    await expect(page.getByTestId('reader-result-1-inspector-plain')).toHaveText('keyboard');
  });

  test('sends nothing over the network and releases temporary image references', async ({ page, baseURL }) => {
    await trackObjectUrls(page);
    const net = watchNetwork(page, baseURL!);
    const csp = watchCsp(page);
    await page.goto('/');
    const before = net.requests.length;

    await upload(page, await qrPng('private content 123'));
    await expect(page.getByTestId('reader-result-1')).toBeVisible();

    // An SVG goes through an object URL; it must be revoked straight away.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#fff"/></svg>`;
    await upload(page, Buffer.from(svg), 'blank.svg', 'image/svg+xml');
    await expect(page.getByTestId('reader-no-code')).toBeVisible();

    const after = net.requests.slice(before);
    for (const req of after) {
      expect(new URL(req.url()).origin, req.url()).toBe(new URL(baseURL!).origin);
      expect(req.method()).toBe('GET');
      expect(req.url()).not.toContain('private');
    }
    expect(net.violations).toEqual([]);
    expect(csp).toEqual([]);

    const stats = await objectUrlStats(page);
    expect(stats.created).toBeGreaterThan(0);
    expect(stats.live).toBe(0);

    await page.getByTestId('reader-clear').click();
    await expect(page.getByTestId('reader-results')).toHaveCount(0);
    await expect(page.getByTestId('reader-thumbnail')).toBeHidden();
    expect((await objectUrlStats(page)).live).toBe(0);
  });
});
