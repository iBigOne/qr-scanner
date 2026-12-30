'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Callout, ResetIcon, Section } from '@/components/ui/controls';
import { useToast } from '@/components/ui/toast';
import { Viewfinder } from '@/components/ui/Viewfinder';
import {
  ACCEPT_ATTRIBUTE,
  ImageLoadError,
  checkImageFile,
  imageFromDataTransfer,
  imageToPixels,
  loadImage,
} from '@/lib/image-file';
import { center, readingOrder } from '@/lib/reader/order';
import { readQrCodes, type ReadSymbol } from '@/lib/reader/read';
import { decodeImageData, preloadDecoder, type DecodedSymbol } from '@/lib/zxing';
import { CameraScan } from './CameraScan';
import { ReaderResultCard } from './ReaderResultCard';

/**
 * QR code reader. The image is decoded in this page with WebAssembly: it is
 * never uploaded, stored or sent anywhere, and every temporary reference to it
 * is released as soon as the pixels have been read. When a plain read finds
 * nothing, the reader tries cleaned-up and straightened copies (lib/reader/read.ts).
 *
 * The camera (CameraScan) reads barcodes as well as QR codes, from a phone or a
 * webcam. Its frames are decoded in this page too, and the frame that held a
 * code is shown and marked here like an image.
 */

type Status =
  | { kind: 'idle' }
  | { kind: 'busy'; label: string; step?: string }
  /** `more`: the codes found so far are shown while the rest of the image is still searched. */
  | { kind: 'done'; label: string; more?: boolean }
  | { kind: 'no-code'; label: string }
  | { kind: 'error'; message: string };

const THUMB_MAX = 360;

export function QrReader() {
  const toast = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const thumbRef = useRef<HTMLCanvasElement>(null);
  const runId = useRef(0);
  const alive = useRef(true);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [results, setResults] = useState<ReadSymbol[]>([]);
  const [imageInfo, setImageInfo] = useState<{ width: number; height: number; scaled: boolean } | null>(null);
  const [hasThumb, setHasThumb] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [camera, setCamera] = useState(false);
  const statusId = useId();

  const process = useCallback(async (file: Blob, label: string) => {
    const run = ++runId.current;
    setCamera(false);
    setResults([]);
    setImageInfo(null);
    resetCanvas(thumbRef.current);
    setHasThumb(false);

    const problem = checkImageFile(file);
    if (problem) {
      setStatus({ kind: 'error', message: problem });
      return;
    }

    setStatus({ kind: 'busy', label });
    let pixels: ImageData | null = null;
    let scale = 1;
    try {
      const image = await loadImage(file);
      try {
        if (run !== runId.current) return;
        pixels = imageToPixels(image);
        scale = pixels.width / image.width;
        drawThumbnail(thumbRef.current, image.source, image.width, image.height);
        setHasThumb(true);
        setImageInfo({ width: image.width, height: image.height, scaled: scale < 1 });
      } finally {
        image.release();
      }

      const decoded = await readQrCodes(
        pixels,
        (image, options) => decodeImageData(image, { formats: ['QRCode'], maxSymbols: 16, ...options }),
        {
          onStep: (step) => {
            if (run === runId.current && alive.current) setStatus({ kind: 'busy', label, step });
          },
          onFound: (found) => {
            if (run !== runId.current || !alive.current) return;
            setResults(readingOrder(found));
            setStatus({ kind: 'done', label, more: true });
          },
          cancelled: () => run !== runId.current || !alive.current,
        },
      );
      pixels = null;
      if (run !== runId.current || !alive.current) return;

      const ordered = readingOrder(decoded);
      drawMarkers(thumbRef.current, ordered, scale);
      setResults(ordered);
      setStatus(ordered.length ? { kind: 'done', label } : { kind: 'no-code', label });
    } catch (err) {
      pixels = null;
      if (run !== runId.current || !alive.current) return;
      setStatus({
        kind: 'error',
        message:
          err instanceof ImageLoadError
            ? err.message
            : 'The image could not be read. It may be damaged, or this browser may not support the decoder. Try another image or browser.',
      });
    }
  }, []);

  // Start loading the decoder early, so the first image reads without a wait.
  useEffect(() => {
    alive.current = true;
    preloadDecoder();
    return () => {
      alive.current = false;
    };
  }, []);

  // Paste an image anywhere on the page.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      // Leave pastes into text fields alone. The target can be the document itself.
      const target = e.target;
      if (target instanceof Element && target.closest('input, textarea, [contenteditable="true"]')) return;
      const file = imageFromDataTransfer(e.clipboardData);
      if (file) {
        e.preventDefault();
        void process(file, 'Pasted image');
      } else if (e.clipboardData?.types.includes('text/plain')) {
        setStatus({
          kind: 'error',
          message: 'The clipboard holds text, not an image. Copy the image itself (or take a screenshot) and paste again.',
        });
      }
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [process]);

  const fromCamera = useCallback((frame: HTMLCanvasElement, found: DecodedSymbol[]) => {
    runId.current++;
    setCamera(false);
    const ordered = readingOrder(found.map((symbol) => ({ ...symbol, method: 'standard' as const })));
    drawThumbnail(thumbRef.current, frame, frame.width, frame.height);
    drawMarkers(thumbRef.current, ordered, 1);
    setHasThumb(true);
    setImageInfo({ width: frame.width, height: frame.height, scaled: false });
    setResults(ordered);
    setStatus({ kind: 'done', label: 'Camera' });
  }, []);

  const startCamera = () => {
    runId.current++;
    setResults([]);
    setImageInfo(null);
    resetCanvas(thumbRef.current);
    setHasThumb(false);
    setStatus({ kind: 'idle' });
    setCamera(true);
  };

  const clear = () => {
    runId.current++;
    setCamera(false);
    setResults([]);
    setImageInfo(null);
    resetCanvas(thumbRef.current);
    setHasThumb(false);
    setStatus({ kind: 'idle' });
    if (fileInput.current) fileInput.current.value = '';
    toast('Cleared', 'info');
  };

  const busy = status.kind === 'busy';
  const hasContent = status.kind !== 'idle';
  // "QR code" while every code found is one; "code" once a barcode is among them.
  const noun = results.every((r) => r.format === 'QRCode') ? 'QR code' : 'code';

  return (
    <div className="space-y-5">
      <Section
        title="Choose an image, or use the camera"
        description="Photos, screenshots or pasted images. The camera also reads barcodes."
      >
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPT_ATTRIBUTE}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="reader-file-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void process(file, 'Selected image');
            e.target.value = '';
          }}
        />
        {camera ? (
          <CameraScan onFound={fromCamera} onClose={() => setCamera(false)} />
        ) : (
          <Viewfinder locked={dragOver}>
            <button
              type="button"
              data-testid="reader-dropzone"
              aria-describedby={statusId}
              onClick={() => fileInput.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const file = imageFromDataTransfer(e.dataTransfer);
                if (file) void process(file, 'Dropped image');
                else setStatus({ kind: 'error', message: 'Nothing usable was dropped. Drop an image file.' });
              }}
              className={`flex w-full flex-col items-center justify-center gap-1 rounded-sm px-4 py-10 text-center transition-colors ${
                dragOver ? 'bg-accent-soft' : 'bg-surface-2 hover:bg-surface-3'
              }`}
            >
              <span className="text-base font-bold">Select an image, or drop it here</span>
              <span className="text-sm text-muted">
                or press <kbd className="kbd">Ctrl</kbd> + <kbd className="kbd">V</kbd> to paste one
              </span>
            </button>
          </Viewfinder>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          {!camera && (
            <>
              <button type="button" className="btn btn-primary" onClick={() => fileInput.current?.click()} data-testid="reader-upload">
                <UploadIcon />
                Upload image
              </button>
              <button type="button" className="btn btn-primary" onClick={startCamera} data-testid="reader-camera">
                <CameraIcon />
                Use camera
              </button>
            </>
          )}
          <button
            type="button"
            className="btn btn-secondary ml-auto"
            onClick={clear}
            disabled={!hasContent || busy}
            data-testid="reader-clear"
          >
            <ResetIcon />
            Clear
          </button>
        </div>
      </Section>

      <div id={statusId} aria-live="polite" data-testid="reader-status">
        {status.kind === 'busy' && (
          <Callout tone="neutral" role="status" testId="reader-busy">
            Reading {status.label.toLowerCase()}…
            {status.step && (
              <span className="mt-0.5 block text-[0.8125rem] text-muted" data-testid="reader-step">
                No code found at first. Trying harder: {status.step.toLowerCase()}…
              </span>
            )}
          </Callout>
        )}
        {status.kind === 'error' && (
          <Callout tone="danger" title="Can’t read this file" testId="reader-error">
            {status.message}
          </Callout>
        )}
        {status.kind === 'no-code' && (
          <Callout tone="warn" title="No readable QR code found" testId="reader-no-code">
            <p>
              The reader also tried evening out the light, smoothing away a screen’s pixel pattern and straightening a bent
              code.
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              <li>Lay bent or crumpled paper flat, and photograph the printed side, not through the back.</li>
              <li>Crop closer to the code, or use a larger image.</li>
              <li>Keep a light margin (quiet zone) all the way around the code.</li>
              <li>Avoid glare, shadows and blur; photograph straight on in good light.</li>
              <li>Code on a screen? Take a screenshot instead. Photos of screens pick up stripes and blur.</li>
              <li>Images are searched for QR codes only. For a barcode, use the camera.</li>
            </ul>
          </Callout>
        )}
        {status.kind === 'done' && (
          <p className="text-sm font-semibold" data-testid="reader-summary">
            {status.label}: found {results.length} {noun}{results.length === 1 ? '' : 's'}.
            {results.length > 1 && (
              <span className="font-normal text-muted">
                {' '}
                Codes are numbered top to bottom, then left to right, as they appear in the image.
              </span>
            )}
            {status.more && (
              <span className="mt-0.5 block text-[0.8125rem] font-normal text-muted" data-testid="reader-more">
                Looking for more codes in the rest of the image…
              </span>
            )}
          </p>
        )}
      </div>

      <div className={`grid gap-5 ${hasThumb ? 'lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]' : ''}`}>
        <div className={hasThumb ? '' : 'hidden'}>
          <div className="card p-3 lg:sticky lg:top-4">
            <canvas
              ref={thumbRef}
              className="block h-auto max-w-full rounded border border-line"
              role="img"
              aria-label={
                results.length
                  ? `The image, with ${results.length} numbered ${noun} position${results.length === 1 ? '' : 's'} marked`
                  : 'The selected image'
              }
              data-testid="reader-thumbnail"
            />
            {imageInfo && (
              <p className="mt-2 text-[0.8125rem] text-muted">
                {imageInfo.width} × {imageInfo.height} px
                {imageInfo.scaled ? ' · scaled down for decoding' : ''}
              </p>
            )}
          </div>
        </div>

        {results.length > 0 && (
          <ol className="min-w-0 space-y-4" data-testid="reader-results">
            {results.map((r, i) => (
              <li key={i}>
                <ReaderResultCard result={r} index={i} total={results.length} />
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function CameraIcon() {
  return (
    <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 6.5h3l1.5-2h6l1.5 2h3v9h-15z" />
      <circle cx="10" cy="11" r="3" />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13V3.5M6 7.5l4-4 4 4M3.5 13v3.5h13V13" />
    </svg>
  );
}

/** Empties a canvas, releasing its pixel memory. */
function resetCanvas(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function drawThumbnail(canvas: HTMLCanvasElement | null, source: CanvasImageSource, width: number, height: number) {
  if (!canvas) return;
  const scale = Math.min(1, THUMB_MAX / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.dataset.scale = String(scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
}

/** Numbered outlines on the thumbnail, matching the result cards. */
function drawMarkers(canvas: HTMLCanvasElement | null, results: ReadSymbol[], decodeScale: number) {
  if (!canvas || !results.length) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const thumbScale = Number(canvas.dataset.scale ?? 1) / decodeScale;
  const styles = getComputedStyle(document.documentElement);
  const accent = styles.getPropertyValue('--accent').trim() || '#2563eb';
  const onAccent = styles.getPropertyValue('--accent-on').trim() || '#ffffff';
  const r = Math.max(9, Math.round(Math.min(canvas.width, canvas.height) / 22));
  results.forEach((res, i) => {
    const p = res.position;
    const pts = [p.topLeft, p.topRight, p.bottomRight, p.bottomLeft].map((pt) => ({
      x: pt.x * thumbScale,
      y: pt.y * thumbScale,
    }));
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    pts.forEach((pt, k) => (k ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y)));
    ctx.closePath();
    ctx.stroke();
    const c = center(p);
    const cx = c.x * thumbScale;
    const cy = c.y * thumbScale;
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = onAccent;
    ctx.font = `bold ${Math.round(r * 1.2)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), cx, cy + 1);
  });
}
