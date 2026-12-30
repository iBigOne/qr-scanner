/**
 * Clipboard helpers that fail politely.
 *
 * Browsers differ: some block clipboard access outside secure contexts, some
 * cannot put images on the clipboard at all, and permission can be refused.
 * Every function reports what happened so the UI can offer a fallback (usually
 * a download) instead of failing silently.
 */

export type CopyOutcome = 'copied' | 'unsupported' | 'denied' | 'failed';

/**
 * Copies text exactly as given. The fallback writes the string straight into
 * the copy event rather than through a hidden <textarea>, because a textarea
 * would turn CRLF line breaks into LF on the way through.
 */
export async function copyText(text: string): Promise<CopyOutcome> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return 'copied';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        // Fall through to the legacy path, which some browsers still allow.
        return legacyCopy(text) ? 'copied' : 'denied';
      }
    }
  }
  return legacyCopy(text) ? 'copied' : 'unsupported';
}

function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined') return false;
  let wrote = false;
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
    wrote = true;
  };
  document.addEventListener('copy', onCopy);
  try {
    document.execCommand('copy');
  } catch {
    // ignored: `wrote` stays false
  } finally {
    document.removeEventListener('copy', onCopy);
  }
  return wrote;
}

/** Whether this browser can put an image on the clipboard at all. */
export function canCopyImages(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof ClipboardItem !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function'
  );
}

/**
 * Copies a PNG image. Accepts a promise so the image can be produced inside
 * the click handler without losing the user gesture (Safari requires this).
 */
export async function copyPng(png: Blob | Promise<Blob>): Promise<CopyOutcome> {
  if (!canCopyImages()) return 'unsupported';
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    return 'copied';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotAllowedError') return 'denied';
    return 'failed';
  }
}

export const COPY_FAILURE_MESSAGE: Record<Exclude<CopyOutcome, 'copied'>, string> = {
  unsupported: 'This browser can’t copy this to the clipboard.',
  denied: 'The browser blocked clipboard access.',
  failed: 'Copying failed.',
};
