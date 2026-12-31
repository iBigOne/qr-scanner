# QR scanner

Read QR codes and barcodes in your browser. **Nothing is uploaded, and nothing is stored on the server.**

### [Try it at qr.tutt.win →](https://qr.tutt.win)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
  <img alt="The scanner with its Upload image and Use camera buttons, showing an image with two QR codes, numbered 1 and 2, and the text of each one beside it" src="docs/screenshot-light.png">
</picture>

## What it does

- **Reads images and the camera.** Upload, drop or paste a photo or screenshot to read its QR codes, or press **Use camera**. Full-size phone photos up to 64 MP are read without freezing the page. The camera also reads common barcodes, looks closely at the middle of the picture for small codes, and offers a light where the phone allows it.
- **Handles difficult codes.** It evens out poor light, sharpens blurred and tiny codes, straightens bent codes, and repairs damaged codes and codes cut off by the edge of the photo.
- **Reads several codes at once** and numbers them on the image.
- **Shows exactly what is inside**, including hidden characters and the raw bytes.
- **Never opens anything.** Web addresses are pointed out, not turned into links, so you can check them first.
- **Follows your light or dark setting.**

## Privacy

Images and camera frames are read on your own device with [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) (ZXing-C++ compiled to WebAssembly). The site is a set of plain files with no server code, database or analytics. A Content Security Policy tells the browser to block connections to any other site, and a browser test checks that scanning an image sends nothing.

## Run it

```bash
npm install
npm run dev
```

Then open http://localhost:3000. `dev` and `build` first copy the decoder (`zxing_reader.wasm`) from `node_modules` into `public/vendor/`.

## Host it

`npm run build` writes plain files to `out/`, which any web server can serve. Use HTTPS, or browsers will not allow the camera.

A static export drops the security headers in `next.config.ts`, so the web server has to send them. [`deploy/nginx.conf`](deploy/nginx.conf) is a ready nginx example with visitor logs switched off. If you change the headers, change both files.

## Use it in another project

The scanner is plain React with Tailwind CSS v4. The simplest way to use it is to build on this project. To add it to an existing Next.js (App Router) project instead:

1. Copy these folders into your `src/`: `components/qr-scanner`, `components/ui`, `components/text` and `lib`. They import each other through the `@/*` alias for `./src/*`, which is in `tsconfig.json`.
2. Install the runtime packages: `npm install zxing-wasm@3.1.5 qrcode@1.5.4`. `qrcode` provides the error correction used to repair damaged codes.
3. Copy `scripts/copy-zxing-wasm.mjs`, and run it before `dev` and `build`, as in this project's `package.json`. The decoder is loaded from `/vendor/zxing_reader.wasm`; change `WASM_PATH` in `src/lib/zxing.ts` to serve it from somewhere else.
4. Copy the colour tokens, the `@theme inline` block and the `@layer components` classes from `src/app/globals.css` into your stylesheet.
5. Render it in a page:

   ```tsx
   import { QrScanner } from '@/components/qr-scanner/QrScanner';

   export default function Page() {
     return <QrScanner />;
   }
   ```

Outside Next.js (for example Vite with React), the same files work: the `'use client'` lines are ignored, and `public/vendor/zxing_reader.wasm` just has to be served at `/vendor/`.

### Colours

Everything follows the visitor's light or dark setting. To match a brand, change the `--accent` group at the top of `src/app/globals.css`: `--accent-on` is the text colour on the accent, and `--accent-ink` is the accent used as text.

### Security headers

The Content Security Policy uses `connect-src 'self'`, so the page cannot send an image anywhere, even by mistake. It also allows the camera for this site only. If your site has its own policy, the scanner needs at least `script-src 'wasm-unsafe-eval'`, `img-src blob: data:` and `worker-src 'self' blob:`, plus `camera=(self)` in `Permissions-Policy` for "Use camera".

## Tests

```bash
npm test
npx playwright install chromium
npm run test:e2e
```

- `npm test`: 38 decoder tests (Vitest), including hard images: bent and curved codes, photos of screens, light-on-dark codes, blurred and tiny codes, codes cut off by the edge, Micro QR and rMQR, and codes with damaged areas. Two benchmarks are skipped unless asked for: `QR_BENCH=1 npx vitest run tests/unit/reader-quality.bench.test.ts` (blur, noise, compression) and `BENCH=1 npx vitest run tests/unit/geometry.bench.test.ts` (angles, mirroring, cut-off codes).
- `npm run test:e2e`: 21 browser tests (Playwright) covering upload, paste and drop, several codes per image, damaged codes, 12 and 48 MP photos, rotated photos, HEIC files, a fake camera reading a QR code, a barcode and a small code, the camera light, and a check that nothing is sent over the network. The first command installs the test browser.

## Files

| Path | What it is |
| --- | --- |
| `src/components/qr-scanner/QrScanner.tsx` | The component to use: the reader with its toast messages. |
| `src/components/qr-scanner/QrReader.tsx` | Upload button, paste and drop, the thumbnail with numbered markers, and the results. |
| `src/components/qr-scanner/CameraScan.tsx` | Camera scanning from the back camera, with the light button and plain-language errors. |
| `src/components/qr-scanner/ReaderResultCard.tsx` | One decoded code. |
| `src/components/text/TextInspector.tsx` | Exact text, hidden-character markers, character details and raw bytes. |
| `src/components/ui/` | Card sections, messages, switches, copy buttons, toasts and the viewfinder corners. |
| `src/lib/zxing.ts` | Loads the WebAssembly decoder and runs it on pixels. |
| `src/lib/reader/` | The harder reads: the steps in order (`read.ts`), enhancing (`pixels.ts`), straightening (`straighten.ts`), repairing (`repair.ts`) and ordering (`order.ts`). `worker.ts` and `off-thread.ts` run them in a Web Worker so the page stays responsive. |
| `src/lib/image-file.ts` | Checks and decodes image files (upright, large photos scaled to 4096 px), and releases them right after. |
| `src/lib/hidden-chars.ts`, `unicode-names.ts`, `line-endings.ts` | Hidden-character detection and names. |

## License

[MIT](LICENSE)
