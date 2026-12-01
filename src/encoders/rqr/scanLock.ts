import type { RqrDecodeResult } from './decoder';

export type LockTracker = { text: string; matches: number };

export const emptyTracker: LockTracker = { text: '', matches: 0 };

/**
 * Reads needed before the scanner accepts a result. Every RQR v3 read has passed
 * Reed-Solomon error correction (and a format check), so a single read is conclusive.
 */
export function readsNeeded(result: RqrDecodeResult): number {
  return result.version >= 3 ? 1 : 2;
}

/** Feeds one successful read into the tracker; `locked` says whether to accept it now. */
export function trackRead(tracker: LockTracker, result: RqrDecodeResult) {
  const matches = result.text === tracker.text ? tracker.matches + 1 : 1;
  const needed = readsNeeded(result);
  return { tracker: { text: result.text, matches }, needed, locked: matches >= needed };
}

/** Best-effort check for something the user can open; only http(s) is ever linked. */
export function asWebLink(text: string): string | null {
  const trimmed = text.trim();
  if (/\s/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
