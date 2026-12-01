import type { RqrDecodeResult } from './v1.decoder';

/** Main thread → worker: one frame to decode. The pixel buffer is transferred, not copied. */
export type ScanRequest = {
  id: number;
  width: number;
  height: number;
  buffer: ArrayBuffer;
  insets?: number[];
};

export type ScanOutcome =
  | { ok: true; result: RqrDecodeResult; ms: number }
  | { ok: false; error: string; ms: number };

/** Worker → main thread. */
export type ScanResponse = ScanOutcome & { id: number };
