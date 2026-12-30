import { describe, it } from 'vitest';
import { readQrCodes } from '@/lib/reader/read';
import { degrade, flat, glare, qrMatrix, renderScene, type Scene } from '../support/scenes';
import { nodeDecode } from './support/zxing-node';

/**
 * Benchmark, not a test: how the reader copes with poor image quality (blur,
 * motion, noise, JPEG, very low resolution, and mixes of these with glare and
 * shadow). Skipped in `npm test`; run with
 *
 *   QR_BENCH=1 npx vitest run tests/unit/reader-quality.bench.test.ts
 *
 * Synthetic images only: real phone photos also have lens distortion, colour
 * noise and sharpening halos that these do not.
 */

const TEXT = 'https://example.com/asset/0042-ABCD';
const dim = qrMatrix(TEXT, 'M').dim;

type Bench = { name: string; scene: Scene; after?: Parameters<typeof degrade>[1] };

/** A code `module` pixels per module, with a 4-module margin either side, turned slightly. */
function sized(module: number, extra: Partial<Scene> = {}): Scene {
  const size = dim * module;
  const side = Math.round(size + 8 * module + 40);
  return { width: side, height: side, place: flat((side - size) / 2, (side - size) / 2 - 3, size, 0.05), ink: 40, paper: 210, ...extra };
}

const shadow = (x: number) => (x < 180 ? 0.55 : 1);

export const BENCH: Bench[] = [
  // Defocus: blur radius against module size (r4 on 7px modules is about 0.65 module of blur).
  ...[2, 3, 4, 5].map((r) => ({ name: `defocus r${r}, 7px modules`, scene: sized(7, { blur: r }) })),
  ...[8, 9, 10].map((m) => ({ name: `defocus r4, ${m}px modules`, scene: sized(m, { blur: 4 }) })),
  ...[10, 12, 14, 16, 20].map((m) => ({ name: `motion ${m}px, 7px modules`, scene: sized(7), after: { motion: m, angle: 0.3 } })),
  ...[25, 40, 55, 70].map((n) => ({ name: `noise σ${n}, 4px modules`, scene: sized(4), after: { noise: n } })),
  ...[15, 5].map((q) => ({ name: `jpeg q${q}, 3px modules`, scene: sized(3), after: { jpeg: q } })),
  ...[1.6, 1.4, 1.3, 1.2, 1.1].map((m) => ({ name: `low-res ${m}px modules`, scene: sized(m) })),
  { name: 'low-res 1.3px + jpeg q40', scene: sized(1.3), after: { jpeg: 40 } },
  { name: 'low-res 1.4px + noise σ12', scene: sized(1.4), after: { noise: 12 } },
  { name: 'low-res 2px + noise σ20 + jpeg q40', scene: sized(2), after: { noise: 20, jpeg: 40 } },
  { name: 'defocus r2 + noise σ25, 5px', scene: sized(5, { blur: 2 }), after: { noise: 25 } },
  { name: 'defocus r3 + noise σ15, 7px', scene: sized(7, { blur: 3 }), after: { noise: 15 } },
  { name: 'defocus r3 + noise σ25, 5px', scene: sized(5, { blur: 3 }), after: { noise: 25 } },
  { name: 'defocus r2 + glare, 6px', scene: sized(6, { blur: 2, wash: glare(150, 140, 70, 0.75) }) },
  { name: 'defocus r3 + glare, 6px', scene: sized(6, { blur: 3, wash: glare(150, 140, 70, 0.75) }) },
  { name: 'defocus r3 + shadow + jpeg q40, 7px', scene: sized(7, { blur: 3, light: shadow }), after: { jpeg: 40 } },
  { name: 'motion 8 + shadow + jpeg q30, 6px', scene: sized(6, { light: shadow }), after: { motion: 8, angle: 0.3, jpeg: 30 } },
  { name: 'motion 12 + shadow + jpeg q30, 6px', scene: sized(6, { light: shadow }), after: { motion: 12, angle: 0.3, jpeg: 30 } },
  { name: 'defocus r2 + motion 8 + noise σ15 + jpeg q50, 5px', scene: sized(5, { blur: 2 }), after: { motion: 8, angle: 1.2, noise: 15, jpeg: 50 } },
  { name: 'faded + defocus r2 + noise σ12, 5px', scene: sized(5, { blur: 2, ink: 120, paper: 190 }), after: { noise: 12 } },
  { name: 'low-res 2px + defocus r1 + shadow', scene: sized(2, { blur: 1, light: (x) => (x < 50 ? 0.5 : 1) }), after: { noise: 8 } },
];

export function benchImage({ scene, after }: Bench, seed = 1) {
  const image = renderScene(TEXT, 'M', scene, seed);
  return after ? degrade(image, after, seed) : image;
}

describe.runIf(process.env.QR_BENCH)('image-quality benchmark', () => {
  it('reports what reads', async () => {
    await nodeDecode({ data: new Uint8ClampedArray(4 * 16), width: 4, height: 4 }); // warm up
    const rows: string[] = [];
    let ok = 0;
    let total = 0;
    for (const bench of BENCH) {
      const image = benchImage(bench);
      const plain = (await nodeDecode(image)).some((s) => s.text === TEXT);
      let first = NaN;
      const start = performance.now();
      const found = await readQrCodes(image, nodeDecode, { onFound: () => (first ||= performance.now() - start) });
      const all = performance.now() - start;
      const hit = found.find((s) => s.text === TEXT);
      if (hit) ok++;
      total += all;
      rows.push(
        `${bench.name.padEnd(52)} ${image.width}px  plain:${plain ? 'y' : '-'}  ${hit ? hit.method.padEnd(12) : 'FAIL        '} first ${String(Math.round(first || all)).padStart(5)}ms  total ${String(Math.round(all)).padStart(5)}ms`,
      );
    }
    const clean = renderScene('290D2158G012', 'M', { width: 400, height: 400, place: flat(80, 80, 240) });
    let start = performance.now();
    const c = await readQrCodes(clean, nodeDecode);
    rows.push(`clean code: ${c[0]?.method} ${Math.round(performance.now() - start)}ms`);
    const blank = { data: new Uint8ClampedArray(800 * 600 * 4).fill(255), width: 800, height: 600 };
    start = performance.now();
    await readQrCodes(blank, nodeDecode);
    rows.push(`no code (blank 800x600): ${Math.round(performance.now() - start)}ms`);
    const noisy = degrade({ data: new Uint8ClampedArray(800 * 600 * 4).fill(180), width: 800, height: 600 }, { noise: 30, jpeg: 40 });
    start = performance.now();
    await readQrCodes(noisy, nodeDecode);
    rows.push(`no code (grey noise+jpeg 800x600): ${Math.round(performance.now() - start)}ms`);
    rows.push(`read ${ok}/${BENCH.length}, total ${Math.round(total)}ms`);
    console.log(rows.join('\n'));
  }, 600_000);
});
