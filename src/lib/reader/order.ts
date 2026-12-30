/**
 * Helpers for presenting decoded QR codes.
 */

type Pt = { x: number; y: number };
export type Positioned = { position: { topLeft: Pt; topRight: Pt; bottomRight: Pt; bottomLeft: Pt } };

export function center(p: Positioned['position']): Pt {
  return {
    x: (p.topLeft.x + p.topRight.x + p.bottomRight.x + p.bottomLeft.x) / 4,
    y: (p.topLeft.y + p.topRight.y + p.bottomRight.y + p.bottomLeft.y) / 4,
  };
}

function height(p: Positioned['position']): number {
  const ys = [p.topLeft.y, p.topRight.y, p.bottomRight.y, p.bottomLeft.y];
  return Math.max(...ys) - Math.min(...ys);
}

/**
 * Orders codes the way people read them: top to bottom, then left to right.
 * Codes whose centres are within half a code's height of each other count as
 * the same row, so a slightly tilted row still reads left to right.
 */
export function readingOrder<T extends Positioned>(items: T[]): T[] {
  const withCenters = items.map((item) => ({ item, c: center(item.position), h: height(item.position) }));
  withCenters.sort((a, b) => a.c.y - b.c.y);

  const rows: (typeof withCenters)[] = [];
  for (const entry of withCenters) {
    const row = rows[rows.length - 1];
    if (row) {
      const rowY = row.reduce((s, e) => s + e.c.y, 0) / row.length;
      const tolerance = Math.max(entry.h, ...row.map((e) => e.h)) / 2;
      if (Math.abs(entry.c.y - rowY) <= tolerance) {
        row.push(entry);
        continue;
      }
    }
    rows.push([entry]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.c.x - b.c.x).map((e) => e.item));
}

export type LinkKind = { kind: 'web' } | { kind: 'scheme'; scheme: string } | null;

/**
 * Whether decoded text looks like something a phone would open: a web address
 * or another URI scheme (mailto:, tel:, WIFI: ...). Used only to warn; the text
 * is never turned into a link.
 */
export function detectLink(text: string): LinkKind {
  const t = text.trim();
  if (/^(https?:\/\/|www\.)\S/i.test(t)) return { kind: 'web' };
  const scheme = /^([a-z][a-z0-9+.-]{1,20}):\S/i.exec(t);
  if (scheme) return { kind: 'scheme', scheme: scheme[1].toLowerCase() };
  return null;
}
