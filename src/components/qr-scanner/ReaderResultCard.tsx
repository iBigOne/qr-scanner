'use client';

import { useState } from 'react';
import { TextInspector } from '@/components/text/TextInspector';
import { Callout } from '@/components/ui/controls';
import { detectLink } from '@/lib/reader/order';
import type { ReadSymbol } from '@/lib/reader/read';
import { formatName } from '@/lib/zxing';

/**
 * One decoded QR code or barcode. The content is untrusted: it is only ever shown as
 * plain text, never as a link, never opened and never interpreted.
 */
export function ReaderResultCard({ result, index, total }: { result: ReadSymbol; index: number; total: number }) {
  const [showHidden, setShowHidden] = useState(false);
  const link = detectLink(result.text);
  const isQr = result.format === 'QRCode';

  const meta = [
    isQr ? null : formatName(result.format),
    result.version ? `Version ${result.version}` : null,
    result.ecLevel ? `Error correction ${result.ecLevel}` : null,
    result.hasECI ? 'Character set declared (ECI)' : 'No character set declared',
    result.isMirrored ? 'Mirrored' : null,
    result.isInverted ? 'Inverted (light on dark)' : null,
  ].filter(Boolean);

  return (
    <article className="card space-y-3 p-4" data-testid={`reader-result-${index + 1}`} aria-label={`Code ${index + 1} of ${total}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg">
          Code {index + 1} <span className="font-normal text-muted">of {total}</span>
        </h2>
        <p className="text-[0.8125rem] text-muted" data-testid={`reader-result-${index + 1}-meta`}>
          {meta.join(' · ')}
        </p>
      </div>

      {result.method !== 'standard' && (
        <Callout tone="info" testId={`reader-result-${index + 1}-method`}>
          {result.method === 'enhanced'
            ? 'Read after cleaning up the image: evening out the light and contrast, or smoothing away a screen’s pixel pattern.'
            : 'Read after straightening a bent or distorted code. Error correction confirmed the result, but if it matters, check it against what you expect or take a clearer photo.'}
        </Callout>
      )}

      {link && (
        <Callout tone="info" testId={`reader-result-${index + 1}-link-note`}>
          {link.kind === 'web'
            ? 'Looks like a web address. It has not been opened — check it before visiting.'
            : `Looks like a “${link.scheme}:” link. It has not been opened or acted on — check it before using it.`}
        </Callout>
      )}

      <TextInspector
        text={result.text}
        label="Decoded text"
        showHidden={showHidden}
        onShowHiddenChange={setShowHidden}
        rawBytes={result.bytes}
        rawBytesLabel={`Raw ${isQr ? 'QR ' : ''}payload bytes (as returned by the decoder)`}
        downloadFilename={`${isQr ? 'qr-code' : 'code'}-${index + 1}-text.txt`}
        emptyText={`This ${isQr ? 'QR code' : 'code'} contains no text.`}
        testId={`reader-result-${index + 1}-inspector`}
      />
    </article>
  );
}
