/**
 * Micro QR and rMQR symbols for tests. The qrcode package draws only full QR
 * codes; zxing-wasm's full build (already installed) can write these too.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/full';

const require = createRequire(import.meta.url);
let prepared = false;

/** The module grid of a `format` symbol holding `text`, without a quiet zone. */
export async function writeModules(text: string, format: 'MicroQRCode' | 'rMQRCode') {
  if (!prepared) {
    const wasm = readFileSync(require.resolve('zxing-wasm/full/zxing_full.wasm'));
    prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) } });
    prepared = true;
  }
  const { symbol, error } = await writeBarcode(text, { format });
  if (error || !symbol) throw new Error(error || 'no symbol');
  const { data, width, height } = symbol;
  return { width, height, dark: (u: number, v: number) => data[v * width + u] < 128 };
}
