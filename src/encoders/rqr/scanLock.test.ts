import { describe, expect, it } from 'vitest';
import { asWebLink, emptyTracker, trackRead } from './scanLock';
import type { RqrDecodeResult } from './decoder';

const result = (text: string): RqrDecodeResult => ({
  text,
  version: 3,
  gridSize: 21,
  encoding: 0,
  cellsUsed: 10,
  cellsAvailable: 100,
  recoverable: 0.2,
  corrected: 0,
});

describe('scan lock', () => {
  it('accepts a read immediately (Reed-Solomon already verified it)', () => {
    expect(trackRead(emptyTracker, result('hi')).locked).toBe(true);
  });

  it('tracks the latest text', () => {
    const first = trackRead(emptyTracker, result('hi'));
    expect(trackRead(first.tracker, result('ho')).tracker).toEqual({ text: 'ho', matches: 1 });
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
