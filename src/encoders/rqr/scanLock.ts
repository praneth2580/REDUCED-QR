import type { RqrDecodeResult } from './v1.decoder';
import { V2_VERSION } from './v1.format';

/** v1 codes have no checksum, so a weak read must repeat before it is trusted. */
export const V1_MATCHES_TO_LOCK = 2;
const V1_INSTANT_AGREEMENT = 0.93;

export type LockTracker = { text: string; matches: number };

export const emptyTracker: LockTracker = { text: '', matches: 0 };

/** How many identical reads in a row a result needs before the scanner accepts it. */
export function readsNeeded(result: RqrDecodeResult): number {
  // v2 is verified by Reed-Solomon and by re-encoding, so one read is already conclusive.
  if (result.version === V2_VERSION) return 1;
  return (result.agreement ?? 0) >= V1_INSTANT_AGREEMENT ? 1 : V1_MATCHES_TO_LOCK;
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
