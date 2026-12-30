/**
 * The app's decoder settings, run in Node for tests. The browser loads the
 * WebAssembly file from /vendor; here it comes straight from node_modules.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import type { Rgba } from '@/lib/reader/pixels';
import { normalize, readerOptions, type DecodeOptions } from '@/lib/zxing';

const require = createRequire(import.meta.url);
let prepared = false;

export async function nodeDecode(image: Rgba, options?: DecodeOptions) {
  if (!prepared) {
    const wasm = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
    prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) } });
    prepared = true;
  }
  const results = await readBarcodes(image as ImageData, readerOptions(options));
  return results.filter((r) => r.isValid).map(normalize);
}
