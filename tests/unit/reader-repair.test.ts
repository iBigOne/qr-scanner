import QRCode from 'qrcode';
import ReedSolomonEncoder from 'qrcode/lib/core/reed-solomon-encoder';
import { describe, expect, it } from 'vitest';
import { correctBlock, repairModules, SPARE } from '@/lib/reader/repair';
import { drawModules } from '@/lib/reader/straighten';
import { nodeDecode } from './support/zxing-node';

/**
 * The reader's own error correction, which can count bytes as unknown rather
 * than wrong. Checked against the QR encoder's independent Reed-Solomon
 * encoder, and on whole codes with a logo over the middle.
 */

/** Small deterministic random numbers (mulberry32). */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function encodedBlock(rand: () => number, dataLength: number, ecc: number): number[] {
  const data = Uint8Array.from({ length: dataLength }, () => Math.floor(rand() * 256));
  return [...data, ...new ReedSolomonEncoder(ecc).encode(data)];
}

/** `count` different indexes below n. */
function positions(rand: () => number, n: number, count: number): number[] {
  const out = new Set<number>();
  while (out.size < count) out.add(Math.floor(rand() * n));
  return [...out];
}

describe('Reed-Solomon with unknown bytes', () => {
  it.each([
    [9, 17],
    [16, 22],
    [44, 28],
    [119, 30],
  ])('puts right any mix of wrong and unknown bytes within the allowance (%i data bytes, %i correction bytes)', (dataLength, ecc) => {
    const rand = random(dataLength * 1000 + ecc);
    for (let trial = 0; trial < 40; trial++) {
      const block = encodedBlock(rand, dataLength, ecc);
      const unknown = Math.floor(rand() * (ecc - SPARE + 1));
      const wrong = Math.floor((ecc - SPARE - unknown) / 2);
      const damaged = block.slice();
      const spots = positions(rand, block.length, unknown + wrong);
      for (const p of spots) damaged[p] ^= 1 + Math.floor(rand() * 255);
      expect(correctBlock(damaged, ecc, spots.slice(0, unknown))).toEqual(block);
    }
  });

  it('counts each unknown byte once and each wrong byte twice', () => {
    const rand = random(7);
    const ecc = 22;
    const block = encodedBlock(rand, 11, ecc);
    const spots = positions(rand, block.length, 12);
    const damaged = block.slice();
    for (const p of spots) damaged[p] ^= 0x5a;
    // 12 wrong bytes are beyond 22 correction bytes; the same 12 marked unknown are not.
    expect(correctBlock(damaged, ecc, [])).toBeNull();
    expect(correctBlock(damaged, ecc, spots)).toEqual(block);
  });

  it('refuses a block damaged beyond its allowance rather than guessing', () => {
    const rand = random(11);
    for (let trial = 0; trial < 50; trial++) {
      const block = encodedBlock(rand, 16, 22);
      const damaged = block.slice();
      for (const p of positions(rand, block.length, 12)) damaged[p] ^= 1 + Math.floor(rand() * 255);
      expect(correctBlock(damaged, 22, [])).toBeNull();
    }
  });
});

describe('repairing a whole code', () => {
  const TEXT = 'https://example.com/asset/0042-ABCD?site=north&line=7&shift=b&lot=2026-10';

  /** Grey levels as a photo of the code might give them: a red logo over the middle, and some scattered misreads. */
  function photographed(level: 'L' | 'M' | 'Q' | 'H', logoRadius: number, misreads: number) {
    const { modules } = QRCode.create(TEXT, { errorCorrectionLevel: level });
    const dim = modules.size;
    const rand = random(dim + misreads);
    const values = Float32Array.from(modules.data, (d) => (d ? 40 : 215));
    for (let v = 0; v < dim; v++) {
      for (let u = 0; u < dim; u++) {
        if (Math.hypot(u + 0.5 - dim / 2, v + 0.5 - dim / 2) < logoRadius) values[v * dim + u] = 95;
      }
    }
    for (let i = 0; i < misreads; i++) {
      const at = Math.floor(rand() * values.length);
      if (!modules.reservedBit[at]) values[at] = values[at] < 128 ? 150 : 110;
    }
    return { modules, dim, values };
  }

  it('reads a code with a large logo over the middle, which the decoder alone cannot', async () => {
    const { modules, dim, values } = photographed('H', 11, 40);
    const asRead = Uint8Array.from(values, (x) => (x < 128 ? 1 : 0));
    expect(await nodeDecode(drawModules(asRead, dim), { pure: true })).toHaveLength(0);

    const repaired = repairModules(values, 128, dim);
    expect(repaired).toEqual(modules.data);
    const found = await nodeDecode(drawModules(repaired!, dim), { pure: true });
    expect(found.map((f) => f.text)).toEqual([TEXT]);
  });

  it('repairs a mirrored code too', () => {
    const { modules, dim, values } = photographed('H', 8, 20);
    const transpose = <T extends Float32Array | Uint8Array>(m: T) => m.map((_, i) => m[(i % dim) * dim + Math.floor(i / dim)]) as T;
    expect(repairModules(transpose(values), 128, dim)).toEqual(transpose(Uint8Array.from(modules.data)));
  });

  it('gives up on a code damaged beyond repair', () => {
    const { dim, values } = photographed('L', 12, 60);
    expect(repairModules(values, 128, dim)).toBeNull();
  });
});
