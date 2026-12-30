/**
 * Runs the QR reader (read.ts) in a Web Worker, so a large photo never
 * freezes the page. The pixels arrive from the page and the results go back
 * to it; nothing else is sent anywhere. Started by readOffThread (off-thread.ts).
 */

import { decodeImageData } from '@/lib/zxing';
import type { Rgba } from './pixels';
import { readQrCodes } from './read';

const post = (message: unknown) => (self as unknown as Worker).postMessage(message);

self.addEventListener('message', async ({ data: image }: MessageEvent<Rgba>) => {
  try {
    const done = await readQrCodes(image, decodeImageData, {
      onStep: (step) => post({ step }),
      onFound: (found) => post({ found }),
    });
    post({ done });
  } catch (err) {
    post({ error: String(err) });
  }
});
