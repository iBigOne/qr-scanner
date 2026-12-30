import { unicodeName } from './unicode-names';

/**
 * Analysis behind the "Show hidden characters" inspector.
 *
 * Nothing here changes text. It describes it: which characters are invisible
 * or easy to confuse, how many there are by each counting method, and what the
 * UTF-8 bytes look like.
 */

export type CharKind =
  | 'visible'
  | 'space' // U+0020
  | 'tab'
  | 'lf'
  | 'cr'
  | 'nbsp' // U+00A0
  | 'other-space' // other Unicode space separators
  | 'zero-width' // zero-width and other default-ignorable characters
  | 'control'
  | 'format'
  | 'line-separator'
  | 'surrogate';

export type CharToken = {
  /** Position counted in Unicode code points, starting at 0. */
  index: number;
  /** Position in JavaScript (UTF-16) units, for mapping back to the string. */
  utf16Index: number;
  /** Line and column (both from 1), counted in code points. */
  line: number;
  column: number;
  char: string;
  codePoint: number;
  kind: CharKind;
  /** The marker text for non-visible characters, e.g. "[TAB]" or "[U+200B]". */
  marker: string | null;
  /** True for characters after which the display breaks the line. */
  breaksLine: boolean;
};

const ZERO_WIDTH = /^[​-‍⁠﻿͏᠎ᅟᅠㅤﾠ]$/u;
const DEFAULT_IGNORABLE = /^\p{Default_Ignorable_Code_Point}$/u;
const SPACE_SEPARATOR = /^\p{Zs}$/u;
const CONTROL = /^\p{Cc}$/u;
const FORMAT = /^\p{Cf}$/u;
const VARIATION_SELECTOR = /^\p{Variation_Selector}$/u;

export function codePointLabel(cp: number): string {
  return `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
}

export function classify(char: string): CharKind {
  const cp = char.codePointAt(0)!;
  if (cp === 0x20) return 'space';
  if (cp === 0x09) return 'tab';
  if (cp === 0x0a) return 'lf';
  if (cp === 0x0d) return 'cr';
  if (cp === 0xa0) return 'nbsp';
  if (cp >= 0xd800 && cp <= 0xdfff) return 'surrogate';
  if (cp === 0x2028 || cp === 0x2029) return 'line-separator';
  if (SPACE_SEPARATOR.test(char)) return 'other-space';
  if (CONTROL.test(char)) return 'control';
  if (ZERO_WIDTH.test(char)) return 'zero-width';
  if (FORMAT.test(char)) return 'format';
  if (VARIATION_SELECTOR.test(char) || DEFAULT_IGNORABLE.test(char)) return 'zero-width';
  return 'visible';
}

export function markerFor(kind: CharKind, cp: number, compactSpaces = false): string | null {
  switch (kind) {
    case 'visible':
      return null;
    case 'space':
      return compactSpaces ? '·' : '[SPACE]';
    case 'tab':
      return '[TAB]';
    case 'lf':
      return '[LF]';
    case 'cr':
      return '[CR]';
    case 'nbsp':
      return '[NBSP]';
    default:
      return `[${codePointLabel(cp)}]`;
  }
}

/** Splits text into code points, with position and classification for each. */
export function tokenize(text: string, options: { compactSpaces?: boolean; limit?: number } = {}): {
  tokens: CharToken[];
  truncated: boolean;
} {
  const tokens: CharToken[] = [];
  const limit = options.limit ?? Infinity;
  let index = 0;
  let utf16Index = 0;
  let line = 1;
  let column = 1;
  const chars = Array.from(text);

  for (let i = 0; i < chars.length; i++) {
    if (index >= limit) return { tokens, truncated: true };
    const char = chars[i];
    const cp = char.codePointAt(0)!;
    const kind = classify(char);
    const next = chars[i + 1];
    // CR breaks the line only when it is not the first half of a CRLF pair.
    const breaksLine =
      kind === 'lf' || kind === 'line-separator' || (kind === 'cr' && next !== '\n');

    tokens.push({
      index,
      utf16Index,
      line,
      column,
      char,
      codePoint: cp,
      kind,
      marker: markerFor(kind, cp, options.compactSpaces),
      breaksLine,
    });

    index++;
    utf16Index += char.length;
    if (breaksLine) {
      line++;
      column = 1;
    } else if (!(kind === 'cr' && next === '\n')) {
      column++;
    }
  }
  return { tokens, truncated: false };
}

export const KIND_DESCRIPTION: Record<CharKind, string> = {
  visible: 'Visible character',
  space: 'Ordinary space',
  tab: 'Tab',
  lf: 'Line feed (LF): a line break',
  cr: 'Carriage return (CR): part of a Windows CRLF line break, or a line break on its own',
  nbsp: 'No-break space: looks like a space but is a different character',
  'other-space': 'Unicode space: looks like a space but is a different character',
  'zero-width': 'Zero-width or invisible character: takes up no space at all',
  control: 'Control character: not meant to be displayed',
  format: 'Formatting character: invisible, changes how text behaves',
  'line-separator': 'Unicode line or paragraph separator',
  surrogate: 'Lone surrogate: a broken character that cannot be encoded correctly',
};

export const LEGEND: { marker: string; meaning: string; whitespace?: boolean }[] = [
  { marker: '[SPACE]', meaning: 'Ordinary space (U+0020). Shown as · in compact mode.', whitespace: true },
  { marker: '[TAB]', meaning: 'Tab (U+0009)', whitespace: true },
  { marker: '[CR]', meaning: 'Carriage return (U+000D). CR followed by LF is a Windows line break (CRLF).', whitespace: true },
  { marker: '[LF]', meaning: 'Line feed (U+000A), the usual line break', whitespace: true },
  { marker: '[NBSP]', meaning: 'No-break space (U+00A0). Looks like a space, but isn’t one.' },
  { marker: '[U+200B]', meaning: 'Any other hidden character, by code point. U+200B is a zero-width space.' },
];

export type CharDetails = {
  codePoint: string;
  name: string | null;
  kind: string;
  utf8: string;
  utf16: string;
  position: string;
};

export function describeToken(token: CharToken): CharDetails {
  const bytes = utf8Bytes(token.char);
  return {
    codePoint: codePointLabel(token.codePoint),
    name: unicodeName(token.codePoint),
    kind: KIND_DESCRIPTION[token.kind],
    utf8: toHex(bytes),
    utf16: Array.from({ length: token.char.length }, (_, i) =>
      token.char.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0'),
    ).join(' '),
    position: `Character ${token.index + 1} (line ${token.line}, column ${token.column})`,
  };
}

const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

export function utf8Bytes(text: string): Uint8Array {
  return encoder ? encoder.encode(text) : new Uint8Array();
}

export function toHex(bytes: Uint8Array, separator = ' '): string {
  return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(separator);
}

export type TextCounts = {
  codePoints: number;
  utf16Units: number;
  graphemes: number | null;
  utf8Bytes: number;
  hidden: number;
  loneSurrogates: number;
};

export function countText(text: string): TextCounts {
  let codePoints = 0;
  let hidden = 0;
  let loneSurrogates = 0;
  for (const char of text) {
    codePoints++;
    const kind = classify(char);
    if (kind === 'surrogate') loneSurrogates++;
    if (kind !== 'visible' && kind !== 'space' && kind !== 'lf' && kind !== 'cr') hidden++;
  }
  let graphemes: number | null = null;
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)[Symbol.iterator]();
    graphemes = 0;
    while (!segments.next().done) graphemes++;
  }
  return {
    codePoints,
    utf16Units: text.length,
    graphemes,
    utf8Bytes: utf8Bytes(text).length,
    hidden,
    loneSurrogates,
  };
}

/**
 * A copyable, unambiguous rendering of the text: backslash escapes for
 * backslash, tab, CR and LF, and \u{…} for every other hidden character.
 * Visible characters are left as they are.
 */
export function escapeText(text: string): string {
  let out = '';
  for (const char of text) {
    const kind = classify(char);
    if (char === '\\') out += '\\\\';
    else if (kind === 'tab') out += '\\t';
    else if (kind === 'lf') out += '\\n';
    else if (kind === 'cr') out += '\\r';
    else if (kind === 'visible' || kind === 'space') out += char;
    else out += `\\u{${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}}`;
  }
  return out;
}

export type HexRow = { offset: string; hex: string; ascii: string };

/** Classic 16-bytes-per-row hex dump. */
export function hexDump(bytes: Uint8Array, maxBytes = 4096): { rows: HexRow[]; truncated: boolean } {
  const rows: HexRow[] = [];
  const n = Math.min(bytes.length, maxBytes);
  for (let off = 0; off < n; off += 16) {
    const slice = bytes.subarray(off, Math.min(off + 16, n));
    rows.push({
      offset: off.toString(16).toUpperCase().padStart(6, '0'),
      hex: toHex(slice),
      ascii: Array.from(slice, (b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join(''),
    });
  }
  return { rows, truncated: bytes.length > maxBytes };
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
