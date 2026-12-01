/**
 * Decodes camera frames off the main thread. A single decode can take tens to hundreds of
 * milliseconds (more on phones); running it here keeps the video and the page responsive.
 */
import type { ScanRequest, ScanResponse } from './scan.protocol';
import { decodeFromImageData } from './v1.decoder';

// The app's TS config targets the DOM, so describe the one worker API used here.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ScanRequest>) => void) | null;
  postMessage: (message: ScanResponse) => void;
};

scope.onmessage = (event) => {
  const { id, width, height, buffer, insets } = event.data;
  const started = performance.now();
  try {
    const result = decodeFromImageData({ width, height, data: new Uint8ClampedArray(buffer) }, { insets });
    scope.postMessage({ id, ok: true, result, ms: performance.now() - started });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    scope.postMessage({ id, ok: false, error: message, ms: performance.now() - started });
  }
};
