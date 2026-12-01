import type { RqrDecodeResult } from './decoder';

/** Main thread → worker: one frame to decode. The pixel buffer is transferred, not copied. */
export type ScanRequest = {
  id: number;
  width: number;
  height: number;
  buffer: ArrayBuffer;
};

/** A decoded code; dev decoders also say which format it was. */
export type ScanResult = Omit<RqrDecodeResult, 'encoding'> & { encoding: number; formatLabel?: string };

export type ScanOutcome =
  | { ok: true; result: ScanResult; ms: number }
  | { ok: false; error: string; ms: number };

/** Worker → main thread. */
export type ScanResponse = ScanOutcome & { id: number };
