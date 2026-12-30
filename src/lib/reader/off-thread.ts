/**
 * readQrCodes in a Web Worker (worker.ts): the page stays responsive while a
 * photo is read, and the worker's memory is given back as soon as it ends.
 */

import type { Rgba } from './pixels';
import type { ReadHooks, ReadSymbol } from './read';

/** How often, in milliseconds, `hooks.cancelled` is checked while the worker reads. */
const CANCEL_CHECK = 100;

/**
 * Same as readQrCodes with the app's decoder. The image's pixel buffer is
 * handed over to the worker, so it can't be used here afterwards. On cancel
 * the worker is stopped at once and the promise resolves to no codes.
 */
export function readOffThread(image: Rgba, hooks: ReadHooks = {}): Promise<ReadSymbol[]> {
  const { onStep, onFound, cancelled = () => false } = hooks;
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    const end = () => {
      clearInterval(watch);
      worker.terminate();
    };
    const watch = setInterval(() => {
      if (!cancelled()) return;
      end();
      resolve([]);
    }, CANCEL_CHECK);
    worker.onmessage = ({ data }) => {
      if (data.step) onStep?.(data.step);
      else if (data.found) onFound?.(data.found);
      else {
        end();
        if (data.done) resolve(cancelled() ? [] : data.done);
        else reject(new Error(data.error));
      }
    };
    worker.onerror = (e) => {
      end();
      reject(new Error(e.message || 'The reader could not start.'));
    };
    worker.postMessage(image, [image.data.buffer]);
  });
}
