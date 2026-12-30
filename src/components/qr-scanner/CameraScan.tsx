'use client';

import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { Callout } from '@/components/ui/controls';
import { Viewfinder } from '@/components/ui/Viewfinder';
import { CAMERA_FORMATS, decodeImageData, type DecodedSymbol } from '@/lib/zxing';

/** Frames are decoded at most this large; a full-HD picture is scaled down. */
const FRAME_MAX_SIDE = 1280;
/** Pause between decodes, so a phone stays responsive. */
const FRAME_GAP_MS = 120;
/** With nothing read after this long, a tip about blur is shown. */
const HINT_AFTER_MS = 10_000;

/**
 * Reads QR codes and barcodes from a live camera: the phone's back camera, or
 * a webcam, with a choice when there is more than one. Frames are decoded in
 * this page and nothing is recorded or sent. The first frame holding a code is
 * handed to `onFound`, and the camera is switched off.
 */
export function CameraScan({
  onFound,
  onClose,
}: {
  onFound: (frame: HTMLCanvasElement, symbols: DecodedSymbol[]) => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const pickerId = useId();
  const [chosen, setChosen] = useState<string | null>(null);
  const [cameras, setCameras] = useState<{ id: string; label: string }[]>([]);
  const [current, setCurrent] = useState('');
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [struggling, setStruggling] = useState(false);
  /** The phone's light: null where the camera has none the browser can switch. */
  const [light, setLight] = useState<boolean | null>(null);
  const track = useRef<MediaStreamTrack | undefined>(undefined);
  const found = useEffectEvent(onFound);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stopped = false;
    let timer = 0;
    let hintTimer = 0;
    let tick = 0;
    const frame = document.createElement('canvas');
    // iOS can leave the picture paused after the tab or app was in the background.
    const resume = () => {
      if (!document.hidden) void video.current?.play().catch(() => {});
    };
    const stop = () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(hintTimer);
      document.removeEventListener('visibilitychange', resume);
      stream?.getTracks().forEach((t) => t.stop());
    };

    async function scan() {
      const v = video.current;
      if (stopped || !v) return;
      // A hidden tab's camera is paused, so there is nothing new to decode.
      if (v.videoWidth && !document.hidden) {
        const { videoWidth: w, videoHeight: h } = v;
        const scale = Math.min(1, FRAME_MAX_SIDE / Math.max(w, h));
        // Every other frame of a large picture: the middle square at full size, so a small or distant code
        // aimed at keeps all its detail instead of being scaled down with the rest of the picture.
        const side = Math.min(w, h, FRAME_MAX_SIDE);
        const crop = scale < 1 && tick++ % 2 === 1;
        const [sx, sy, sw, sh, dw, dh] = crop
          ? [Math.round((w - side) / 2), Math.round((h - side) / 2), side, side, side, side]
          : [0, 0, w, h, Math.round(w * scale), Math.round(h * scale)];
        if (frame.width !== dw) frame.width = dw;
        if (frame.height !== dh) frame.height = dh;
        const ctx = frame.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(v, sx, sy, sw, sh, 0, 0, dw, dh);
          const symbols = await decodeImageData(ctx.getImageData(0, 0, dw, dh), {
            formats: CAMERA_FORMATS,
            maxSymbols: 8,
          }).catch(() => []);
          if (stopped) return;
          if (symbols.length) {
            stop();
            found(frame, symbols);
            return;
          }
        }
      }
      timer = window.setTimeout(scan, FRAME_GAP_MS);
    }

    async function start() {
      setRunning(false);
      setProblem(null);
      setStruggling(false);
      setLight(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setProblem('This browser cannot use a camera here. Choose an image instead.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            // A chosen camera keeps the full-size picture; asked for by id alone, browsers often give 640 × 480.
            ...(chosen ? { deviceId: { exact: chosen } } : { facingMode: { ideal: 'environment' } }),
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        });
      } catch (err) {
        if (!stopped) setProblem(cameraProblem(err));
        return;
      }
      if (stopped || !video.current) return stop();
      track.current = stream.getVideoTracks()[0];
      await autofocus(track.current);
      // torch is not in TypeScript's DOM types, and many browsers (often iOS ones) do not offer it.
      if ((track.current?.getCapabilities?.() as { torch?: boolean } | undefined)?.torch) setLight(false);
      video.current.srcObject = stream;
      await video.current.play().catch(() => {});
      if (stopped) return;
      setRunning(true);
      document.addEventListener('visibilitychange', resume);
      hintTimer = window.setTimeout(() => setStruggling(true), HINT_AFTER_MS);
      // Camera names are only given once access is allowed, so the list is read now.
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (stopped) return;
      const inputs = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
      setCameras(inputs.map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` })));
      setCurrent(stream.getVideoTracks()[0]?.getSettings().deviceId ?? '');
      void scan();
    }

    void start();
    return stop;
  }, [chosen]);

  return (
    <div className="space-y-3" data-testid="reader-camera-view">
      {problem ? (
        <Callout tone="danger" title="Can’t use the camera" testId="reader-camera-problem">
          {problem}
        </Callout>
      ) : (
        <Viewfinder locked={running}>
          <div className="relative overflow-hidden rounded-sm bg-black">
            <video
              ref={video}
              muted
              playsInline
              aria-label="Camera picture"
              className="mx-auto block max-h-[60vh] w-full object-contain"
            />
            {!running && (
              <p className="absolute inset-0 grid place-items-center text-sm text-white">Starting the camera…</p>
            )}
          </div>
        </Viewfinder>
      )}
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <button type="button" className="btn btn-secondary" onClick={onClose} data-testid="reader-camera-close">
          {problem ? 'Close' : 'Stop camera'}
        </button>
        {light !== null && (
          <button
            type="button"
            className="btn btn-secondary"
            aria-pressed={light}
            onClick={() => {
              const on = !light;
              track.current
                ?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] })
                .then(() => setLight(on), () => {});
            }}
            data-testid="reader-camera-light"
          >
            {light ? 'Light off' : 'Light on'}
          </button>
        )}
        {cameras.length > 1 && (
          <label htmlFor={pickerId} className="flex items-center gap-2 text-sm">
            Camera
            <select
              id={pickerId}
              className="input"
              value={current}
              onChange={(e) => setChosen(e.target.value)}
              data-testid="reader-camera-picker"
            >
              {cameras.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {!problem && (
        <p className="text-[0.8125rem] text-muted" role="status">
          Point the camera at a QR code or barcode and hold it steady.
        </p>
      )}
      {struggling && !problem && (
        <Callout tone="warn" title="Nothing read yet" testId="reader-camera-hint">
          Too blurry? Hold the code further away: most webcams can’t focus closer than about 30–50 cm. A bigger code
          helps too. If there’s a Camera menu, check the right camera is picked.
        </Callout>
      )}
    </div>
  );
}

/** Asks for continuous autofocus where the camera offers it. Many webcams have fixed focus and simply don't. */
async function autofocus(track: MediaStreamTrack | undefined) {
  // focusMode is not in TypeScript's DOM types yet; Firefox has no getCapabilities at all.
  const modes = (track?.getCapabilities?.() as { focusMode?: string[] } | undefined)?.focusMode;
  if (!track || !modes?.includes('continuous')) return;
  await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {});
}

function cameraProblem(err: unknown): string {
  switch (err instanceof DOMException ? err.name : '') {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'The browser was not allowed to use the camera. Allow camera access for this site (usually from the icon in the address bar), then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera was found. Connect a webcam, or choose an image instead.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera could not be started. Another app may be using it: close that app and try again.';
    default:
      return 'The camera could not be started in this browser. Choose an image instead.';
  }
}
