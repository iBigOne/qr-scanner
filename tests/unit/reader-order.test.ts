import { describe, expect, it } from 'vitest';
import { detectLink, readingOrder } from '@/lib/reader/order';

const box = (id: string, x: number, y: number, size = 100) => ({
  id,
  position: {
    topLeft: { x, y },
    topRight: { x: x + size, y },
    bottomRight: { x: x + size, y: y + size },
    bottomLeft: { x, y: y + size },
  },
});

describe('readingOrder', () => {
  it('orders top to bottom, then left to right', () => {
    const items = [box('d', 300, 400), box('b', 300, 0), box('a', 0, 10), box('c', 0, 400)];
    expect(readingOrder(items).map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('keeps a slightly tilted row together', () => {
    const items = [box('right', 400, 0), box('left', 0, 40)];
    expect(readingOrder(items).map((i) => i.id)).toEqual(['left', 'right']);
  });

  it('handles a single code and an empty list', () => {
    expect(readingOrder([box('only', 5, 5)]).map((i) => i.id)).toEqual(['only']);
    expect(readingOrder([])).toEqual([]);
  });
});

describe('detectLink', () => {
  it('spots web addresses and other schemes without changing anything', () => {
    expect(detectLink('https://example.no/x')).toEqual({ kind: 'web' });
    expect(detectLink('  www.example.com ')).toEqual({ kind: 'web' });
    expect(detectLink('mailto:someone@example.com')).toEqual({ kind: 'scheme', scheme: 'mailto' });
    expect(detectLink('WIFI:T:WPA;S:net;;')).toEqual({ kind: 'scheme', scheme: 'wifi' });
    expect(detectLink('PART-12345')).toBeNull();
    expect(detectLink('Time 12:30')).toBeNull();
  });
});
