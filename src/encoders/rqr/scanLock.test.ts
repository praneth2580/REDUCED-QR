import { describe, expect, it } from 'vitest';
import { asWebLink, emptyTracker, readsNeeded, trackRead } from './scanLock';
import type { RqrDecodeResult } from './v1.decoder';

const result = (text: string, version: number, agreement = 0.85): RqrDecodeResult => ({
  text,
  version,
  agreement,
  gridSize: 21,
  cellsUsed: 10,
  cellsAvailable: 100,
  backupLevel: 10,
});

describe('scan lock', () => {
  it('accepts a v2 read immediately (Reed-Solomon already verified it)', () => {
    expect(trackRead(emptyTracker, result('hi', 2)).locked).toBe(true);
  });

  it('needs two identical v1 reads unless agreement is very high', () => {
    expect(readsNeeded(result('hi', 1, 0.95))).toBe(1);
    const first = trackRead(emptyTracker, result('hi', 1));
    expect(first.locked).toBe(false);
    expect(trackRead(first.tracker, result('hi', 1)).locked).toBe(true);
  });

  it('restarts the count when a v1 read disagrees', () => {
    const first = trackRead(emptyTracker, result('hi', 1));
    const other = trackRead(first.tracker, result('ho', 1));
    expect(other.locked).toBe(false);
    expect(other.tracker).toEqual({ text: 'ho', matches: 1 });
  });
});

describe('asWebLink', () => {
  it.each([
    ['https://example.com/rqr', 'https://example.com/rqr'],
    ['  http://a.b/c?d=1  ', 'http://a.b/c?d=1'],
  ])('links %s', (text, href) => expect(asWebLink(text)).toBe(href));

  it.each(['javascript:alert(1)', 'hello world', 'see https://example.com', 'ftp://x.y', 'data:text/html,hi'])(
    'does not link %s',
    (text) => expect(asWebLink(text)).toBeNull()
  );
});
