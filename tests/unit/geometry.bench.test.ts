import { describe, expect, it } from 'vitest';
import { readQrCodes } from '@/lib/reader/read';
import { flat, renderScene, tilted, turned, type Scene } from '../support/scenes';
import { nodeDecode } from './support/zxing-node';
import { writeModules } from './support/zxing-writer';

/**
 * Benchmark, not a test: graded synthetic photos of codes at steep angles,
 * turned, mirrored, cut off, covered, behind big logos, with no margin, and
 * Micro QR / rMQR codes. Prints which read and how long each took.
 * Run with: BENCH=1 npx vitest run tests/unit/geometry.bench.test.ts
 */

const W = 520;
const TEXT = 'https://example.com/g/0042';
const deg = Math.PI / 180;

/** A square code `size` across, centred, its right edge receding to `far` of its height (a turn about the vertical axis). */
function steep(far: number, angle = 0, size = 260): Scene['place'] {
  const c = W / 2;
  const h = size / 2;
  // Left edge at full height, right edge shorter and pulled in (foreshortened).
  const place = tilted([
    { x: c - h, y: c - h },
    { x: c - h + size * (0.35 + 0.65 * far), y: c - h * far },
    { x: c - h + size * (0.35 + 0.65 * far), y: c + h * far },
    { x: c - h, y: c + h },
  ]);
  return angle ? turned(place, angle, c, c) : place;
}

type Bench = { name: string; scene: Scene; text?: string; ec?: 'L' | 'M' | 'Q' | 'H' };
const base = { width: W, height: W, noise: 6 };

function cases(micro: Scene['code'], rmqr: Scene['code']): Bench[] {
  const list: Bench[] = [];
  for (const a of [0, 15, 30, 45, 60, 75, 90, 135, 200, 290]) list.push({ name: `turned ${a}°`, scene: { ...base, place: turned(flat(130, 130, 260), a * deg, W / 2, W / 2) } });
  for (const far of [0.8, 0.65, 0.5, 0.4, 0.3, 0.2]) list.push({ name: `steep far=${far}`, scene: { ...base, place: steep(far) } });
  for (const far of [0.65, 0.5, 0.4]) list.push({ name: `steep far=${far} turned 30°`, scene: { ...base, place: steep(far, 30 * deg) } });
  for (const far of [1, 0.65, 0.5, 0.4]) list.push({ name: `mirrored far=${far} turned 20°`, scene: { ...base, place: steep(far, 20 * deg), mirror: true } });
  // Small codes at steep angles, tilted about both axes, a little blurred.
  for (const [far, size] of [[0.5, 140], [0.4, 120], [0.3, 140], [0.5, 90]] as const)
    list.push({ name: `small ${size}px steep far=${far} blurred`, scene: { ...base, place: steep(far, 40 * deg, size), blur: 1 } });
  for (const k of [0.15, 0.25, 0.35])
    list.push({
      name: `tilted both ways ${k}`,
      scene: { ...base, place: tilted([{ x: 120, y: 140 }, { x: 400 - 300 * k, y: 120 + 200 * k }, { x: 420 - 200 * k, y: 400 - 100 * k }, { x: 100 + 100 * k, y: 380 }]) },
    });
  // Cut off at the right edge (the side with one finder) and the bottom edge.
  for (const off of [0.03, 0.06, 0.1, 0.15, 0.2]) list.push({ name: `cut off right ${off * 100}%`, scene: { ...base, place: flat(W - 260 * (1 - off), 130, 260) } });
  for (const off of [0.03, 0.06, 0.1, 0.15]) list.push({ name: `cut off bottom ${off * 100}%`, scene: { ...base, place: flat(130, W - 260 * (1 - off), 260) } });
  for (const off of [0.03, 0.06, 0.1, 0.15]) list.push({ name: `cut off left ${off * 100}% (finders)`, scene: { ...base, place: flat(-260 * off, 130, 260) } });
  list.push({ name: 'cut off right 10%, mirrored, turned 10°', scene: { ...base, place: turned(flat(W - 234, 130, 260), 10 * deg, W, W / 2), mirror: true } });
  list.push({ name: 'cut off right 10%, steep far=0.6', scene: { ...base, place: tilted([{ x: 300, y: 130 }, { x: 560, y: 180 }, { x: 560, y: 340 }, { x: 300, y: 390 }]) } });
  list.push({ name: 'cut off bottom 10%, blurred', scene: { ...base, place: flat(130, W - 234, 260), blur: 2 } });
  // Covered: a dark patch over the lower right (no finder) and over a finder.
  for (const f of [0.1, 0.15, 0.2, 0.25]) list.push({ name: `covered lower right ${f * 100}%`, ec: 'Q', scene: { ...base, place: flat(130, 130, 260), cover: { x: 390 - 260 * f, y: 300, width: 200, height: 200, shade: 90 } } });
  for (const f of [0.3, 0.5, 0.7]) list.push({ name: `finder ${f * 100}% covered`, ec: 'Q', scene: { ...base, place: flat(130, 130, 260), cover: { x: 100, y: 100, width: 30 + 60 * f, height: 200, shade: 200 } } });
  for (const r of [4, 6, 7, 8]) list.push({ name: `logo radius ${r} (H)`, ec: 'H', scene: { ...base, place: flat(130, 130, 260, 0.2), logo: { radius: r, shade: 120 } } });
  for (const r of [4, 6]) list.push({ name: `logo radius ${r} steep (H)`, ec: 'H', scene: { ...base, place: steep(0.6), logo: { radius: r, shade: 120 } } });
  // No quiet zone: decoration printed right up to the code, or the code cut out and stuck on a dark surface.
  for (const q of [1, 3, 6]) list.push({ name: `decoration ${q} modules deep at the edge`, scene: { ...base, place: flat(130, 130, 260, 0.1), clutter: q } });
  for (const m of [0, 0.5, 1]) {
    const edge = 130 - (260 / 25) * m;
    const inside = (x: number, y: number) => x >= edge && y >= edge && x < W - edge && y < W - edge;
    list.push({ name: `on a dark surface, ${m}-module margin`, scene: { ...base, place: flat(130, 130, 260), light: (x, y) => (inside(x, y) ? 1 : 0.25) } });
  }
  if (micro) {
    list.push({ name: 'Micro QR flat', scene: { ...base, place: flat(170, 170, 180), code: micro } });
    list.push({ name: 'Micro QR turned 30°', scene: { ...base, place: turned(flat(170, 170, 180), 30 * deg, W / 2, W / 2), code: micro } });
    list.push({ name: 'Micro QR steep', scene: { ...base, place: steep(0.6, 0, 180), code: micro } });
    list.push({ name: 'Micro QR mirrored', scene: { ...base, place: flat(170, 170, 180), code: micro, mirror: true } });
  }
  if (rmqr) {
    list.push({ name: 'rMQR flat', scene: { ...base, place: flat(60, 200, 400), code: rmqr } });
    list.push({ name: 'rMQR turned 20°', scene: { ...base, place: turned(flat(60, 200, 400), 20 * deg, W / 2, W / 2), code: rmqr } });
  }
  return list;
}

describe.runIf(process.env.BENCH)('geometry benchmark', () => {
  it('reports', async () => {
    const micro = await writeModules('M42', 'MicroQRCode');
    const rmqr = await writeModules('RMQR-0042', 'rMQRCode');
    const rows: string[] = [];
    let ok = 0;
    let total = 0;
    const all = cases(micro, rmqr);
    for (const [i, c] of all.entries()) {
      const text = c.name.startsWith('Micro') ? 'M42' : c.name.startsWith('rMQR') ? 'RMQR-0042' : (c.text ?? TEXT);
      const image = renderScene(text, c.ec ?? 'M', c.scene, i + 1);
      const t0 = performance.now();
      let first = 0;
      const found = await readQrCodes(image, nodeDecode, { onFound: () => (first ||= performance.now() - t0) });
      const ms = performance.now() - t0;
      const hit = found.find((f) => f.text === text);
      const wrong = found.filter((f) => f.text !== text).length;
      ok += hit ? 1 : 0;
      total += ms;
      rows.push(`${hit ? 'READ' : '----'} ${(hit?.method ?? '').padEnd(12)} ${(first || ms).toFixed(0).padStart(6)} ms to read, ${ms.toFixed(0).padStart(6)} ms in all  ${c.name}${wrong ? `  (+${wrong} WRONG)` : ''}`);
    }
    const clean = renderScene(TEXT, 'M', { ...base, place: flat(130, 130, 260) });
    let t0 = performance.now();
    let cleanFirst = 0;
    await readQrCodes(clean, nodeDecode, { onFound: () => (cleanFirst ||= performance.now() - t0) });
    const cleanMs = performance.now() - t0;
    const blank = { data: new Uint8ClampedArray(800 * 600 * 4).fill(255), width: 800, height: 600 };
    t0 = performance.now();
    await readQrCodes(blank, nodeDecode);
    const blankMs = performance.now() - t0;
    console.log(`${rows.join('\n')}\n\nread ${ok}/${all.length}, mean ${(total / all.length).toFixed(0)} ms, clean ${cleanFirst.toFixed(0)} ms to read (${cleanMs.toFixed(0)} ms in all), no code ${blankMs.toFixed(0)} ms`);
    expect(ok).toBeGreaterThan(0);
  }, 600_000);
});
