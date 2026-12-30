import { describe, expect, it } from 'vitest';
import { capSize, flattenBackground, resize, stretchContrast, toGray, type Gray } from '@/lib/reader/pixels';
import { readQrCodes } from '@/lib/reader/read';
import {
  binarizeAdaptive,
  cleanDark,
  codeCorners,
  findFinders,
  fitCubic,
  fitCurved,
  regions,
  sampleModules,
  type Control,
} from '@/lib/reader/straighten';
import { formatName } from '@/lib/zxing';
import { bent, degrade, flat, qrMatrix, renderScene, turned, wrapped, type Scene } from '../support/scenes';
import { nodeDecode } from './support/zxing-node';
import { writeModules } from './support/zxing-writer';

/**
 * The QR reader's harder attempts, on synthetic photos of codes in poor
 * condition. Each case first checks that a plain read fails, so the test
 * really exercises the harder step it names.
 */

type Case = { text: string; ec: 'L' | 'M' | 'Q'; scene: Scene };

const center = (p: { topLeft: { x: number; y: number }; bottomRight: { x: number; y: number } }) => ({
  x: (p.topLeft.x + p.bottomRight.x) / 2,
  y: (p.topLeft.y + p.bottomRight.y) / 2,
});

async function expectRead({ text, ec, scene }: Case, method: 'enhanced' | 'straightened') {
  const image = renderScene(text, ec, scene);
  expect(await nodeDecode(image), 'a plain read should fail on this image').toHaveLength(0);
  const found = await readQrCodes(image, nodeDecode);
  expect(found).toHaveLength(1);
  expect(found[0].text).toBe(text);
  expect(found[0].method).toBe(method);
  // The reported position is in the original image, around the code's middle.
  const dim = qrMatrix(text, ec).dim;
  const truth = scene.place(dim / 2, dim / 2, dim);
  const c = center(found[0].position);
  expect(Math.hypot(c.x - truth.x, c.y - truth.y)).toBeLessThan(0.15 * scene.width);
  return found[0];
}

describe('image clean-up', () => {
  const sample = (g: Gray, x: number, y: number) => g.data[y * g.width + x];

  it('evens out a hard shadow so paper is white and print is dark on both sides', () => {
    const width = 200;
    const height = 100;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const shade = x < 100 ? 0.3 : 1;
        // A small dark square on each side: smaller than the area the paper brightness is judged over.
        const ink = x % 100 > 45 && x % 100 < 55 && y > 45 && y < 55 ? 40 : 200;
        const i = (y * width + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = ink * shade;
        data[i + 3] = 255;
      }
    }
    const out = stretchContrast(flattenBackground(toGray({ data, width, height })));
    // Paper in the shadow and in the light ends up equally bright...
    expect(Math.abs(sample(out, 10, 10) - sample(out, 190, 10))).toBeLessThan(25);
    expect(sample(out, 10, 10)).toBeGreaterThan(200);
    // ...and the print on both sides equally dark.
    expect(sample(out, 50, 50)).toBeLessThan(80);
    expect(sample(out, 150, 50)).toBeLessThan(80);
  });

  it('resizes and caps the size', () => {
    const g: Gray = { data: new Uint8ClampedArray(400 * 300).fill(128), width: 400, height: 300 };
    expect(resize(g, 0.5)).toMatchObject({ width: 200, height: 150 });
    expect(resize(g, 2)).toMatchObject({ width: 800, height: 600 });
    const capped = capSize(g, 200);
    expect(capped.scale).toBe(0.5);
    expect(capped.gray.width).toBe(200);
    expect(capSize(g, 1000).scale).toBe(1);
  });
});

describe('straightening building blocks', () => {
  it('finds the three finder patterns of a bent code and puts them in order', () => {
    const scene: Scene = { width: 600, height: 520, place: bent(110, 60, 380, 40, 0.3), ink: 50, paper: 200 };
    const image = renderScene('FINDERS', 'M', scene);
    const g = stretchContrast(flattenBackground(toGray(image)));
    const r = regions(cleanDark(binarizeAdaptive(g, 75), g.width, g.height, 1), g.width, g.height);
    const finders = findFinders(r, g.width, g.height);
    expect(finders).toHaveLength(3);
    const [corner] = codeCorners(finders);
    const dim = qrMatrix('FINDERS', 'M').dim;
    for (const [found, u, v] of [
      [corner.tl, 3.5, 3.5],
      [corner.tr, dim - 3.5, 3.5],
      [corner.bl, 3.5, dim - 3.5],
    ] as const) {
      const truth = scene.place(u, v, dim);
      expect(Math.hypot(found.x - truth.x, found.y - truth.y)).toBeLessThan(3);
    }
  });

  it('undoes blur when sampling modules, so a light module between dark ones reads light', () => {
    const text = 'https://example.com/asset/0042-ABCD';
    const { dim, dark } = qrMatrix(text, 'M');
    const scene: Scene = { width: 299, height: 299, place: flat(48, 45, dim * 7, 0.05), ink: 40, paper: 210, blur: 3 };
    const g = stretchContrast(flattenBackground(toGray(renderScene(text, 'M', scene))));
    const { values, threshold } = sampleModules(g, (u, v) => scene.place(u, v, dim), dim);
    let wrong = 0;
    for (let i = 0; i < values.length; i++) if (values[i] < threshold !== dark(i % dim, Math.floor(i / dim))) wrong++;
    // Without undoing the blur, about 20 modules come out wrong here.
    expect(wrong).toBe(0);
  });

  it('a cubic fit reproduces a cubic bend exactly, where a quadratic cannot', () => {
    const dim = 29;
    const truth = (u: number, v: number) => ({ x: 100 + 10 * u + 0.01 * u ** 3, y: 50 + 9 * v - 0.005 * v ** 3 });
    const points: Control[] = [];
    for (let v = 0; v <= dim; v++) for (let u = 0; u <= dim; u++) points.push({ u, v, ...truth(u, v), w: 1 });
    const worst = (map: (u: number, v: number) => { x: number; y: number }) =>
      Math.max(...points.map((p) => Math.hypot(map(p.u, p.v).x - p.x, map(p.u, p.v).y - p.y)));
    expect(worst(fitCubic(points, dim)!)).toBeLessThan(0.1);
    expect(worst(fitCurved(points, dim)!)).toBeGreaterThan(5);
  });
});

describe('reading codes in poor condition', () => {
  it('reads a clean code straight away', async () => {
    const image = renderScene('290D2158G012', 'M', { width: 400, height: 400, place: flat(80, 80, 240) });
    const found = await readQrCodes(image, nodeDecode);
    expect(found.map((f) => [f.text, f.method])).toEqual([['290D2158G012', 'standard']]);
  });

  it('faded print: reads after evening out light and contrast', async () => {
    await expectRead(
      { text: 'FADED-0001', ec: 'L', scene: { width: 420, height: 420, place: flat(90, 90, 240, 0.3), ink: 175, paper: 200, noise: 14 } },
      'enhanced',
    );
  }, 20_000);

  it('a hard shadow across a low-contrast code: reads after evening out the light', async () => {
    await expectRead(
      {
        text: 'SHADOW-TEST-0042',
        ec: 'M',
        scene: { width: 500, height: 400, place: flat(120, 70, 260), ink: 120, paper: 175, light: (x) => (x < 250 ? 0.35 : 1), noise: 12 },
      },
      'enhanced',
    );
  }, 20_000);

  it('a tiny code in a large photo: reads after enlarging', async () => {
    await expectRead({ text: 'TINY-CODE', ec: 'M', scene: { width: 700, height: 500, place: flat(300, 200, 44), noise: 6 } }, 'enhanced');
  }, 20_000);

  it('a light-on-dark code photographed off a screen, striped by its pixels: reads after smoothing them away', async () => {
    await expectRead(
      {
        text: 'https://example.com/screen/0042',
        ec: 'M',
        scene: {
          width: 480,
          height: 480,
          place: flat(100, 100, 280, 0.04),
          ink: 215,
          paper: 45,
          light: (x, y) => 1 - 0.6 * (0.5 + 0.5 * Math.sin(2 * Math.PI * (y / 5.5 + x / 41))),
          noise: 8,
        },
      },
      'enhanced',
    );
  }, 20_000);

  it('bent paper seen through the back of the sheet, with lines across it: reads after straightening', async () => {
    const found = await expectRead(
      {
        text: '290D2158G012',
        ec: 'L',
        scene: {
          width: 600,
          height: 520,
          place: bent(110, 60, 380, 40, 0.3),
          mirror: true,
          ink: 70,
          paper: 190,
          light: (x) => (x < 300 ? 0.6 : 1),
          lines: { x: [250, 420], y: [180, 330], width: 3, shade: 0.7 },
          noise: 10,
        },
      },
      'straightened',
    );
    expect(found.isMirrored).toBe(true);
  }, 30_000);

  it('a larger code on a label wrapped round a pipe: reads after straightening', async () => {
    await expectRead(
      {
        text: 'https://example.com/asset/0042-ABCD',
        ec: 'M',
        scene: { width: 560, height: 460, place: wrapped(110, 70, 320, 2.5), ink: 40, paper: 210, noise: 5 },
      },
      'straightened',
    );
  }, 30_000);

  it('a bent version 3 code: reads after straightening, using its alignment pattern', async () => {
    await expectRead(
      {
        text: 'https://example.com/asset/0042-ABCD',
        ec: 'M',
        scene: { width: 640, height: 560, place: bent(110, 70, 400, 50, 0.3), ink: 40, paper: 210, noise: 5 },
      },
      'straightened',
    );
  }, 30_000);

  it('a turned code with decoration right up to its edges, as on packaging: reads after straightening', async () => {
    await expectRead(
      {
        text: 'https://example.com/asset/0042-ABCD?site=north&line=7&shift=b&lot=2026-10',
        ec: 'M',
        scene: { width: 560, height: 560, place: turned(flat(130, 130, 300), Math.PI / 4, 280, 280), clutter: 5, noise: 6, blur: 1 },
      },
      'straightened',
    );
  }, 30_000);

  it('a light-on-dark label on bent paper: reads after straightening its negative', async () => {
    const found = await expectRead(
      { text: 'https://example.com/a/0042', ec: 'M', scene: { width: 560, height: 560, place: bent(130, 120, 300, 40, 0.3), ink: 215, paper: 45, noise: 8 } },
      'straightened',
    );
    expect(found.isInverted).toBe(true);
  }, 30_000);

  it('a code cut off by the right edge of the photo, through a finder: reads after straightening', async () => {
    // A tenth of the code (two and a half modules) is outside the photo.
    await expectRead({ text: 'https://example.com/g/0042', ec: 'M', scene: { width: 520, height: 520, place: flat(286, 130, 260), noise: 6 } }, 'straightened');
  }, 30_000);

  it('a blurred code cut off by the bottom edge of the photo: reads after straightening', async () => {
    await expectRead(
      { text: 'https://example.com/g/0042', ec: 'M', scene: { width: 520, height: 520, place: flat(130, 286, 260), noise: 6, blur: 2 } },
      'straightened',
    );
  }, 30_000);

  it('a code cut off through two finders, by the left edge: reads after straightening', async () => {
    await expectRead({ text: 'https://example.com/g/0042', ec: 'M', scene: { width: 520, height: 520, place: flat(-26, 130, 260), noise: 6 } }, 'straightened');
  }, 30_000);

  it('reads Micro QR and rMQR codes, turned, and names them', async () => {
    for (const [text, format, size] of [
      ['M42', 'MicroQRCode', 180],
      ['RMQR-0042', 'rMQRCode', 400],
    ] as const) {
      const code = await writeModules(text, format);
      const place = turned(flat(260 - size / 2, 230, size), 0.35, 260, 260);
      const found = await readQrCodes(renderScene(text, 'M', { width: 520, height: 520, place, code, noise: 6 }), nodeDecode);
      expect(found.map((f) => f.text)).toEqual([text]);
      expect(formatName(found[0].format)).toBe(format === 'MicroQRCode' ? 'Micro QR code' : 'rMQR code');
    }
  }, 30_000);

  it('several codes in one photo, one of them bent: shows the easy one at once, then finds the bent one too', async () => {
    const easy = renderScene('EASY-0001', 'M', { width: 1000, height: 520, place: flat(640, 140, 260), noise: 4 });
    const hard = renderScene('290D2158G012', 'L', {
      width: 1000,
      height: 520,
      place: bent(110, 60, 380, 40, 0.3),
      mirror: true,
      ink: 70,
      paper: 190,
      light: (x) => (x < 300 ? 0.6 : 1),
      noise: 10,
    });
    // One photo of both: wherever either has print, it shows. Shaped like the
    // browser's ImageData, whose size lives on the prototype rather than the object.
    const data = easy.data.map((v, i) => Math.min(v, hard.data[i]));
    const image = Object.assign(Object.create({ width: easy.width, height: easy.height }), { data });
    const early: string[][] = [];
    const found = await readQrCodes(image, nodeDecode, { onFound: (codes) => early.push(codes.map((c) => c.text)) });
    expect(early[0]).toEqual(['EASY-0001']);
    expect(found.map((f) => [f.text, f.method])).toEqual([
      ['EASY-0001', 'standard'],
      ['290D2158G012', 'straightened'],
    ]);
  }, 30_000);

  it('gives up on an image without a code, quickly', async () => {
    const image = { data: new Uint8ClampedArray(800 * 600 * 4).fill(255), width: 800, height: 600 };
    const started = Date.now();
    expect(await readQrCodes(image, nodeDecode)).toEqual([]);
    expect(Date.now() - started).toBeLessThan(5000);
  }, 20_000);

  it('stops when cancelled, and reports each harder step as it starts', async () => {
    const image = renderScene('FADED-0001', 'L', { width: 420, height: 420, place: flat(90, 90, 240, 0.3), ink: 175, paper: 200, noise: 14 });
    const steps: string[] = [];
    const found = await readQrCodes(image, nodeDecode, { onStep: (s) => steps.push(s), cancelled: () => steps.length > 0 });
    expect(found).toEqual([]);
    expect(steps).toEqual(['Evening out light and contrast']);
  }, 20_000);
});

describe('reading poor-quality photos', () => {
  const TEXT = 'https://example.com/asset/0042-ABCD';
  const dim = qrMatrix(TEXT, 'M').dim;
  /** A code `module` pixels per module, slightly turned, in a photo just bigger than it. */
  const sized = (module: number, extra: Partial<Scene> = {}): Scene => {
    const size = dim * module;
    const side = Math.round(size + 8 * module + 40);
    return { width: side, height: side, place: flat((side - size) / 2, (side - size) / 2 - 3, size, 0.05), ink: 40, paper: 210, ...extra };
  };

  async function expectStraightened(scene: Scene, after?: Parameters<typeof degrade>[1]) {
    const sharp = renderScene(TEXT, 'M', scene);
    const image = after ? degrade(sharp, after) : sharp;
    expect(await nodeDecode(image), 'a plain read should fail on this image').toHaveLength(0);
    const found = await readQrCodes(image, nodeDecode);
    expect(found.map((f) => [f.text, f.method])).toEqual([[TEXT, 'straightened']]);
    const truth = scene.place(dim / 2, dim / 2, dim);
    const c = center(found[0].position);
    expect(Math.hypot(c.x - truth.x, c.y - truth.y)).toBeLessThan(0.15 * scene.width);
  }

  it('a code far away, about 1.3 pixels per module: reads after enlarging and sharpening', async () => {
    await expectStraightened(sized(1.3));
  }, 30_000);

  it('a code far away with sensor noise: reads after enlarging and sharpening', async () => {
    await expectStraightened(sized(1.4), { noise: 12 });
  }, 30_000);

  it('an out-of-focus code with sensor noise: reads after sharpening and undoing the blur module by module', async () => {
    await expectStraightened(sized(7, { blur: 3 }), { noise: 15 });
  }, 30_000);
});
