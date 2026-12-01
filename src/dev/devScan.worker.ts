/** Dev-only scanning worker: reads any RQR format (v3 and every v4 palette). */
import type { ScanRequest, ScanResponse } from '../encoders/rqr/scan.protocol';
import { decodeAnyImage } from '../encoders/rqr/v4/codec';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ScanRequest>) => void) | null;
  postMessage: (message: ScanResponse) => void;
};

scope.onmessage = (event) => {
  const { id, width, height, buffer } = event.data;
  const started = performance.now();
  try {
    const result = decodeAnyImage({ width, height, data: new Uint8ClampedArray(buffer) });
    scope.postMessage({ id, ok: true, result, ms: performance.now() - started });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    scope.postMessage({ id, ok: false, error: message, ms: performance.now() - started });
  }
};
