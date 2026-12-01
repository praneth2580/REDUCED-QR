import type { ScanOutcome, ScanResponse } from './scan.protocol';
import { decodeFromImageData } from './v1.decoder';

export type { ScanOutcome };

type Pixels = { width: number; height: number; data: Uint8ClampedArray };

/**
 * Sends frames to the decode worker, one at a time. Falls back to decoding on the main
 * thread when workers are unavailable or the worker fails to load, so scanning still works.
 */
export class RqrScanClient {
  private worker: Worker | null = null;
  private pending = new Map<number, (outcome: ScanOutcome) => void>();
  private nextId = 1;
  private disposed = false;
  private readonly onWorkerFailure?: (reason: string) => void;

  constructor(onWorkerFailure?: (reason: string) => void) {
    this.onWorkerFailure = onWorkerFailure;
    if (typeof Worker === 'undefined') return;
    try {
      this.worker = new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (event: MessageEvent<ScanResponse>) => {
        const { id, ...outcome } = event.data;
        const resolve = this.pending.get(id);
        this.pending.delete(id);
        resolve?.(outcome as ScanOutcome);
      };
      this.worker.onerror = (event) => {
        event.preventDefault();
        this.failWorker(event.message || 'Decode worker failed to load.');
      };
    } catch (error) {
      this.worker = null;
      this.onWorkerFailure?.(error instanceof Error ? error.message : String(error));
    }
  }

  get usesWorker(): boolean {
    return this.worker !== null;
  }

  /** Decodes one frame. The frame's pixel buffer is handed to the worker and must not be reused. */
  decode(image: Pixels, insets?: number[]): Promise<ScanOutcome> {
    if (this.disposed) return Promise.resolve({ ok: false, error: 'Scanner stopped.', ms: 0 });
    if (!this.worker) return this.decodeHere(image, insets);

    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      const buffer = image.data.buffer as ArrayBuffer;
      this.worker?.postMessage({ id, width: image.width, height: image.height, buffer, insets }, [buffer]);
    });
  }

  dispose() {
    this.disposed = true;
    this.worker?.terminate();
    this.worker = null;
    this.settleAll('Scanner stopped.');
  }

  private failWorker(reason: string) {
    this.worker?.terminate();
    this.worker = null;
    this.settleAll(reason);
    this.onWorkerFailure?.(reason);
  }

  private settleAll(reason: string) {
    for (const resolve of this.pending.values()) resolve({ ok: false, error: reason, ms: 0 });
    this.pending.clear();
  }

  private decodeHere(image: Pixels, insets?: number[]): Promise<ScanOutcome> {
    // Yield first so the UI can paint before the synchronous decode.
    return new Promise((resolve) => {
      setTimeout(() => {
        const started = performance.now();
        try {
          const result = decodeFromImageData(image, { insets });
          resolve({ ok: true, result, ms: performance.now() - started });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          resolve({ ok: false, error: message, ms: performance.now() - started });
        }
      }, 0);
    });
  }
}
