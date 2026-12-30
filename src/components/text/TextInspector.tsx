'use client';

import { useId, useMemo, useState } from 'react';
import {
  bytesEqual,
  countText,
  describeToken,
  escapeText,
  hexDump,
  LEGEND,
  tokenize,
  utf8Bytes,
  type CharToken,
} from '@/lib/hidden-chars';
import { describeLineEndings, summarizeLineEndings } from '@/lib/line-endings';
import { Callout, Checkbox, CopyButton, DownloadIcon, Switch } from '@/components/ui/controls';
import { downloadText } from '@/lib/download';

/**
 * The shared hidden-character inspector.
 *
 * Shows text either plainly or with every invisible or easily-confused
 * character marked ([SPACE], [TAB], [CR], [LF], [NBSP], [U+200B] ...). The
 * markers are display only: they are not part of the text, cannot be selected,
 * and "Copy" always copies the underlying text exactly. Nothing here
 * ever removes or changes a character.
 */

const INSPECT_LIMIT = 20000;

export type TextInspectorProps = {
  text: string;
  /** What this text is, e.g. "Decoded text" or "Cleaned text". */
  label: string;
  showHidden: boolean;
  onShowHiddenChange?: (show: boolean) => void;
  /** Hide the toggle when another control drives showHidden. */
  hideToggle?: boolean;
  /** Render the text itself when hidden characters are off. Default true. */
  renderPlain?: boolean;
  /** Raw bytes from a decoder, shown separately from the text's own UTF-8. */
  rawBytes?: Uint8Array;
  rawBytesLabel?: string;
  /** Show the "Copy" and "Copy escaped" buttons. Default true. */
  copyActions?: boolean;
  /** With copyActions, also offer the exact text as a .txt download under this name. */
  downloadFilename?: string;
  emptyText?: string;
  testId?: string;
  /** Extra buttons placed next to the copy buttons. */
  actions?: React.ReactNode;
};

export function TextInspector({
  text,
  label,
  showHidden,
  onShowHiddenChange,
  hideToggle,
  renderPlain = true,
  rawBytes,
  rawBytesLabel = 'Raw payload bytes reported by the decoder',
  copyActions = true,
  downloadFilename,
  emptyText = 'Nothing to show yet.',
  testId = 'inspector',
  actions,
}: TextInspectorProps) {
  const [compactSpaces, setCompactSpaces] = useState(false);
  const [showHex, setShowHex] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const viewId = useId();

  const { tokens, truncated } = useMemo(
    () => (showHidden ? tokenize(text, { compactSpaces, limit: INSPECT_LIMIT }) : { tokens: [], truncated: false }),
    [text, showHidden, compactSpaces],
  );
  const counts = useMemo(() => countText(text), [text]);
  const lineEndings = useMemo(() => summarizeLineEndings(text), [text]);

  const selectedToken: CharToken | undefined = selected !== null ? tokens[selected] : undefined;
  const details = selectedToken ? describeToken(selectedToken) : null;

  const select = (i: number | null) => {
    if (i === null || tokens.length === 0) return setSelected(null);
    setSelected(Math.max(0, Math.min(tokens.length - 1, i)));
  };

  return (
    <div className="space-y-2" data-testid={testId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-semibold">{label}</div>
        <div className="flex flex-wrap items-center gap-2">
          {!hideToggle && onShowHiddenChange && (
            <Switch
              label="Show hidden characters"
              checked={showHidden}
              onChange={(v) => {
                onShowHiddenChange(v);
                setSelected(null);
              }}
              testId={`${testId}-toggle`}
            />
          )}
          {copyActions && (
            <>
              <CopyButton
                text={text}
                label="Copy"
                copiedMessage="Copied the text"
                disabled={text.length === 0}
                testId={`${testId}-copy-original`}
              />
              <CopyButton
                text={() => escapeText(text)}
                label="Copy escaped"
                copiedMessage="Copied the escaped representation"
                disabled={text.length === 0}
                testId={`${testId}-copy-escaped`}
              />
              {downloadFilename && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={text.length === 0}
                  onClick={() => downloadText(text, downloadFilename)}
                  data-testid={`${testId}-download`}
                >
                  <DownloadIcon />
                  Download .txt
                </button>
              )}
            </>
          )}
          {actions}
        </div>
      </div>

      {copyActions && (lineEndings.lf > 0 || lineEndings.cr > 0) && (
        <p className="text-[0.8125rem] text-muted" data-testid={`${testId}-lf-note`}>
          On Windows, the clipboard stores every line break as CRLF, so LF or lone CR breaks may paste as CRLF.
          {downloadFilename ? ' Download the .txt file to keep them exactly.' : ''}
        </p>
      )}

      {text.length === 0 ? (
        renderPlain || showHidden ? (
          <div className="rounded-md border border-dashed border-line-strong p-3 text-sm text-muted">{emptyText}</div>
        ) : null
      ) : showHidden ? (
        <>
          <div
            id={viewId}
            role="group"
            tabIndex={0}
            aria-label={`${label} with hidden characters marked. Use the arrow keys to step through characters.`}
            className={`mono overflow-auto whitespace-pre-wrap break-all rounded-md border border-line-strong bg-surface p-3 text-sm leading-7 max-h-80`}
            data-testid={`${testId}-view`}
            onClick={(e) => {
              const el = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
              if (el) select(Number(el.dataset.i));
            }}
            onKeyDown={(e) => {
              const keys: Record<string, () => number | null> = {
                ArrowRight: () => (selected === null ? 0 : selected + 1),
                ArrowLeft: () => (selected === null ? 0 : selected - 1),
                Home: () => 0,
                End: () => tokens.length - 1,
                Escape: () => null,
              };
              if (keys[e.key]) {
                e.preventDefault();
                select(keys[e.key]());
              }
            }}
          >
            {tokens.map((t) =>
              t.marker ? (
                <span key={t.index}>
                  <span
                    data-i={t.index}
                    aria-pressed={selected === t.index}
                    className={`hc-marker ${['space', 'tab', 'cr', 'lf'].includes(t.kind) ? 'hc-marker-ws' : ''}`}
                  >
                    {t.marker}
                  </span>
                  {t.breaksLine ? '\n' : null}
                </span>
              ) : (
                <span key={t.index} data-i={t.index} aria-pressed={selected === t.index} className="hc-char">
                  {t.char}
                </span>
              ),
            )}
          </div>
          {truncated && (
            <p className="text-[0.8125rem] text-muted">
              Showing the first {INSPECT_LIMIT.toLocaleString('en')} characters. Counts and copy buttons cover the whole
              text.
            </p>
          )}

          <div aria-live="polite" className="min-h-6 text-sm" data-testid={`${testId}-details`}>
            {details ? (
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded-md bg-surface-2 p-2.5 text-[0.8125rem]">
                <dt className="text-muted">Code point</dt>
                <dd className="mono font-semibold">{details.codePoint}</dd>
                <dt className="text-muted">Name</dt>
                <dd>{details.name ?? <span className="text-muted">Name not included in this tool</span>}</dd>
                <dt className="text-muted">Type</dt>
                <dd>{details.kind}</dd>
                <dt className="text-muted">Position</dt>
                <dd>{details.position}</dd>
                <dt className="text-muted">UTF-8 bytes</dt>
                <dd className="mono">{details.utf8}</dd>
                <dt className="text-muted">UTF-16 units</dt>
                <dd className="mono">{details.utf16}</dd>
              </dl>
            ) : (
              <p className="text-[0.8125rem] text-muted">Click a character, or focus the text and use ← →, to see its details.</p>
            )}
          </div>

          <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-[0.8125rem] sm:grid-cols-2" data-testid={`${testId}-counts`}>
            <CountRow label="Characters (Unicode code points)" value={counts.codePoints} />
            {counts.graphemes !== null && (
              <CountRow label="Visible characters (grapheme clusters)" value={counts.graphemes} />
            )}
            <CountRow label="UTF-16 code units (JavaScript length)" value={counts.utf16Units} />
            <CountRow label="UTF-8 bytes (encoded by this tool)" value={counts.utf8Bytes} testId={`${testId}-utf8-bytes`} />
            <CountRow label="Hidden or special characters" value={counts.hidden} />
            <div className="flex justify-between gap-3 sm:col-span-2">
              <dt className="text-muted">Line breaks</dt>
              <dd>{describeLineEndings(lineEndings)}</dd>
            </div>
          </dl>

          {counts.loneSurrogates > 0 && (
            <Callout tone="warn">
              This text contains {counts.loneSurrogates} broken character{counts.loneSurrogates === 1 ? '' : 's'} (lone
              surrogates). UTF-8 cannot represent them; the byte count and hex view show them as the replacement
              character EF BF BD.
            </Callout>
          )}

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Checkbox label="Compact space markers (·)" checked={compactSpaces} onChange={setCompactSpaces} />
            <Switch label="Show UTF-8 hex" checked={showHex} onChange={setShowHex} testId={`${testId}-hex-toggle`} />
          </div>

          <details className="text-[0.8125rem]">
            <summary className="cursor-pointer font-semibold">Legend</summary>
            <ul className="mt-2 space-y-1">
              {LEGEND.map((l) => (
                <li key={l.marker} className="flex items-start gap-2">
                  <span className={`hc-marker shrink-0 ${l.whitespace ? 'hc-marker-ws' : ''}`}>{l.marker}</span>
                  <span>{l.meaning}</span>
                </li>
              ))}
              <li className="text-muted">
                Markers are only shown here. They are not part of the text, and “Copy” never includes them.
              </li>
            </ul>
          </details>

          {showHex && (
            <div className="space-y-3">
              <HexView
                title="UTF-8 encoding of the text shown above"
                note="Computed by this tool from the text. This is not necessarily the original bytes of a file or QR code."
                bytes={utf8Bytes(text)}
                testId={`${testId}-hex`}
              />
              {rawBytes && (
                <>
                  <HexView
                    title={rawBytesLabel}
                    note="Exactly as the decoding library returned them, before any character-set conversion."
                    bytes={rawBytes}
                    testId={`${testId}-raw-hex`}
                  />
                  {bytesEqual(rawBytes, utf8Bytes(text)) ? (
                    <Callout tone="ok">The raw payload bytes are identical to the UTF-8 encoding of the decoded text.</Callout>
                  ) : (
                    <Callout tone="info">
                      The raw payload bytes differ from the UTF-8 encoding of the decoded text. The decoder converted
                      them from another character set (or the payload is binary). Rely on the raw bytes when exact
                      content matters.
                    </Callout>
                  )}
                </>
              )}
            </div>
          )}
        </>
      ) : renderPlain ? (
        <div
          className={`mono overflow-auto whitespace-pre-wrap break-all rounded-md border border-line-strong bg-surface p-3 text-sm max-h-80`}
          data-testid={`${testId}-plain`}
        >
          {text}
        </div>
      ) : null}
    </div>
  );
}

function CountRow({ label, value, testId }: { label: string; value: number; testId?: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="font-semibold tabular-nums" data-testid={testId}>
        {value.toLocaleString('en')}
      </dd>
    </div>
  );
}

function HexView({ title, note, bytes, testId }: { title: string; note: string; bytes: Uint8Array; testId?: string }) {
  const { rows, truncated } = useMemo(() => hexDump(bytes), [bytes]);
  return (
    <div data-testid={testId}>
      <p className="text-sm font-semibold">
        {title} <span className="font-normal text-muted">({bytes.length.toLocaleString('en')} bytes)</span>
      </p>
      <p className="text-[0.8125rem] text-muted">{note}</p>
      <div className="mono mt-1 max-h-64 overflow-auto rounded-md border border-line bg-surface-2 p-2 text-xs leading-5">
        {rows.length === 0 ? (
          <span className="text-muted">No bytes.</span>
        ) : (
          rows.map((r) => (
            <div key={r.offset} className="whitespace-pre">
              <span className="text-muted">{r.offset}</span>  {r.hex.padEnd(47, ' ')}  <span className="text-muted">{r.ascii}</span>
            </div>
          ))
        )}
        {truncated && <div className="text-muted">… first 4,096 bytes shown</div>}
      </div>
    </div>
  );
}
