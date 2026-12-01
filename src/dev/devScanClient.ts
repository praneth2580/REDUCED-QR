import { RqrScanClient } from '../encoders/rqr/scanClient';
import { decodeAnyImage } from '../encoders/rqr/v4/codec';

/** Scan client that reads every format, for the dev workbench's live scanner. */
export function createDevScanClient(onWorkerFailure: (reason: string) => void): RqrScanClient {
  return new RqrScanClient(onWorkerFailure, {
    createWorker: () =>
      new Worker(new URL('./devScan.worker.ts', import.meta.url), { type: 'module' }),
    decodeHere: decodeAnyImage,
  });
}
