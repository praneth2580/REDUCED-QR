/** Runs camera-lab jobs off the main thread: encode, render, film, decode, score. */
import { CONDITIONS, renderCode, shoot, type Pixels } from './cameraSim';
import type { LabJob, LabResult } from './lab.protocol';
import { variantById, type EncodedVariant } from './variants';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<LabJob>) => void) | null;
  postMessage: (message: LabResult, transfer: Transferable[]) => void;
};

const cache = new Map<string, { encoded: EncodedVariant; source: Pixels }>();

function downscale(image: Pixels, side = 320): Pixels {
  const scale = image.width / side;
  const data = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const from = (Math.floor(y * scale) * image.width + Math.floor(x * scale)) * 4;
      const to = (y * side + x) * 4;
      data[to] = image.data[from];
      data[to + 1] = image.data[from + 1];
      data[to + 2] = image.data[from + 2];
      data[to + 3] = 255;
    }
  }
  return { width: side, height: side, data };
}

scope.onmessage = (event) => {
  const job = event.data;
  const variant = variantById(job.variant);
  const key = `${job.variant}\u0000${job.text}`;
  let entry = cache.get(key);
  if (!entry) {
    const encoded = variant.encode(job.text);
    entry = { encoded, source: renderCode(encoded.grid) };
    cache.clear();
    cache.set(key, entry);
  }
  const frame = shoot(
    entry.source,
    CONDITIONS[job.condition].conditions,
    job.frame,
    3 + job.condition
  );
  const result = variant.decodeImage(frame, entry.encoded);
  const ok = result.ok && result.text === job.text;
  const preview = downscale(frame);
  scope.postMessage(
    {
      id: job.id,
      ok,
      error: result.ok && !ok ? 'Decoded the wrong text' : result.error,
      corrected: result.corrected,
      ms: result.ms,
      cellErrorRate: result.cellErrorRate,
      preview: {
        width: preview.width,
        height: preview.height,
        buffer: preview.data.buffer as ArrayBuffer,
      },
    },
    [preview.data.buffer as ArrayBuffer]
  );
};
