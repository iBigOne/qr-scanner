/**
 * Line-ending bookkeeping.
 *
 * Browsers normalise every line break inside a <textarea> to LF, so a textarea
 * cannot hold CRLF or a lone CR. The app keeps the exact text separately
 * and only uses the textarea to display and edit it; these helpers translate
 * between the two without ever converting line endings on their own.
 */

export type LineEndingStyle = 'none' | 'LF' | 'CRLF' | 'CR' | 'mixed';

export type LineEndingSummary = {
  lf: number;
  crlf: number;
  cr: number;
  style: LineEndingStyle;
};

export function summarizeLineEndings(text: string): LineEndingSummary {
  let lf = 0;
  let crlf = 0;
  let cr = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) {
        crlf++;
        i++;
      } else {
        cr++;
      }
    } else if (c === 10) {
      lf++;
    }
  }
  const kinds = [lf > 0, crlf > 0, cr > 0].filter(Boolean).length;
  const style: LineEndingStyle =
    kinds === 0 ? 'none' : kinds > 1 ? 'mixed' : lf ? 'LF' : crlf ? 'CRLF' : 'CR';
  return { lf, crlf, cr, style };
}

export function describeLineEndings(s: LineEndingSummary): string {
  if (s.style === 'none') return 'No line breaks';
  const parts: string[] = [];
  if (s.lf) parts.push(`${s.lf} × LF`);
  if (s.crlf) parts.push(`${s.crlf} × CRLF`);
  if (s.cr) parts.push(`${s.cr} × CR (lone)`);
  return `${s.style === 'mixed' ? 'Mixed line breaks' : `${s.style} line breaks`}: ${parts.join(', ')}`;
}

/** Converts every line break (LF, CRLF and lone CR) to the chosen style. */
export function convertLineEndings(text: string, to: 'LF' | 'CRLF'): string {
  return text.replace(/\r\n|\r|\n/g, to === 'LF' ? '\n' : '\r\n');
}

/**
 * What a textarea would show for `exact`, plus a map from every position in
 * that display string to the matching position in the exact string.
 * `map` has display.length + 1 entries, so the end position maps as well.
 */
export function toDisplay(exact: string): { display: string; map: number[] } {
  let display = '';
  const map: number[] = [];
  for (let i = 0; i < exact.length; i++) {
    const c = exact.charCodeAt(i);
    map.push(i);
    if (c === 13) {
      display += '\n';
      if (exact.charCodeAt(i + 1) === 10) i++;
    } else {
      display += exact[i];
    }
  }
  map.push(exact.length);
  return { display, map };
}

/**
 * Applies an edit made in the textarea to the exact text.
 *
 * The textarea reports a whole new (normalised) value. The changed region is
 * found by comparing it with the old display value, and only that region of
 * the exact text is replaced, so every untouched CR, CRLF and LF survives.
 * Line breaks typed by the user follow the text's existing style: CRLF if all
 * existing breaks are CRLF, otherwise LF.
 */
export function applyDisplayEdit(exact: string, nextDisplay: string): string {
  const { display, map } = toDisplay(exact);
  if (display === nextDisplay) return exact;

  let start = 0;
  const maxStart = Math.min(display.length, nextDisplay.length);
  while (start < maxStart && display[start] === nextDisplay[start]) start++;

  let endOld = display.length;
  let endNew = nextDisplay.length;
  while (endOld > start && endNew > start && display[endOld - 1] === nextDisplay[endNew - 1]) {
    endOld--;
    endNew--;
  }

  const inserted = nextDisplay.slice(start, endNew);
  const newline = summarizeLineEndings(exact).style === 'CRLF' ? '\r\n' : '\n';
  const insertedExact = newline === '\n' ? inserted : inserted.replace(/\n/g, newline);

  return exact.slice(0, map[start]) + insertedExact + exact.slice(map[endOld]);
}

/**
 * Inserts text (for example from the clipboard, which may contain CRLF) at a
 * textarea selection given in display positions, keeping its line breaks.
 */
export function insertAtDisplaySelection(
  exact: string,
  selectionStart: number,
  selectionEnd: number,
  insert: string,
): { text: string; caret: number } {
  const { map } = toDisplay(exact);
  const s = map[Math.max(0, Math.min(selectionStart, map.length - 1))];
  const e = map[Math.max(0, Math.min(selectionEnd, map.length - 1))];
  const text = exact.slice(0, s) + insert + exact.slice(e);
  // Caret goes after the inserted text, measured in display positions.
  const caret = toDisplay(exact.slice(0, s) + insert).display.length;
  return { text, caret };
}
