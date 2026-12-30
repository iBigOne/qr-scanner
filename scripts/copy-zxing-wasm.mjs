// Copies the QR/barcode reader's WebAssembly file into public/vendor, so the
// app serves it itself. Without this, the library would download it from a
// public CDN, and the scanner promises that nothing leaves your own site.
//
// Runs before `dev` and `build`. The copied file is gitignored: it always comes
// from the exact version in node_modules.

import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// The package exports the .wasm path (but not its package.json).
const source = require.resolve('zxing-wasm/reader/zxing_reader.wasm');
const pkgPath = join(dirname(source), '..', '..', 'package.json');
const { version } = JSON.parse(readFileSync(pkgPath, 'utf8'));

const targetDir = join(root, 'public', 'vendor');
mkdirSync(targetDir, { recursive: true });
copyFileSync(source, join(targetDir, 'zxing_reader.wasm'));

console.log(`zxing-wasm ${version}: reader copied to public/vendor/zxing_reader.wasm`);
