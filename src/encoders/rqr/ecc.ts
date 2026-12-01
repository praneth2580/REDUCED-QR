import { ReedSolomonError, RS_MAX_BLOCK, rsDecode, rsEncode } from './reedsolomon';

/**
 * Byte layout of an error-corrected (v2) RQR code, filling every data cell of the grid:
 *
 *   [ meta block ][ interleaved data+parity blocks ... ][ meta block copy ]
 *
 * - The meta block is 4 bytes (version, reserved, data length hi/lo) plus 8 Reed-Solomon
 *   parity bytes, so it survives 4 bad bytes. It is stored at both ends of the code so one
 *   smudged corner cannot make the code unreadable.
 * - The body is split into Reed-Solomon blocks of at most 255 bytes. Data is spread evenly
 *   over the blocks and every spare byte becomes parity, so small messages in a big grid
 *   get very strong protection.
 * - Blocks are interleaved byte by byte, so a contiguous burst of damage is shared across
 *   all blocks instead of wiping out one.
 *
 * The decoder only knows the grid size up front; everything else is derived from the meta
 * block, which is why the block plan is a pure function of (body length, data length).
 */

export const META_DATA_BYTES = 4;
export const META_PARITY_BYTES = 8;
export const META_BLOCK_BYTES = META_DATA_BYTES + META_PARITY_BYTES;
export const MIN_ECC_RATIO = 0.25;
export const MIN_PARITY_BYTES = 4;
const MAX_DATA_BYTES = 0xffff;

export type EccBlock = { total: number; data: number };

export class RqrEccError extends Error {
  /** True when the meta block decoded, i.e. this really is an error-corrected RQR code. */
  metaFound: boolean;

  constructor(message: string, metaFound: boolean) {
    super(message);
    this.name = 'RqrEccError';
    this.metaFound = metaFound;
  }
}

export function bodyLength(capacityBytes: number): number {
  return capacityBytes - 2 * META_BLOCK_BYTES;
}

function spread(amount: number, parts: number): number[] {
  const base = Math.floor(amount / parts);
  const extra = amount % parts;
  return Array.from({ length: parts }, (_, i) => base + (i < extra ? 1 : 0));
}

/** Splits the body into Reed-Solomon blocks. Returns null if the data cannot fit at all. */
export function planBlocks(bodyLen: number, dataLen: number): EccBlock[] | null {
  if (bodyLen <= 0 || dataLen < 0 || dataLen > bodyLen) return null;
  const count = Math.ceil(bodyLen / RS_MAX_BLOCK);
  const totals = spread(bodyLen, count);
  const datas = spread(dataLen, count);
  return totals.map((total, i) => ({ total, data: datas[i] }));
}

export function minimumParity(blockTotal: number): number {
  return Math.max(MIN_PARITY_BYTES, Math.ceil(blockTotal * MIN_ECC_RATIO));
}

/** True when every block keeps at least the minimum share of parity bytes. */
export function meetsMinimumEcc(plan: EccBlock[]): boolean {
  return plan.every((block) => block.total - block.data >= minimumParity(block.total));
}

/** Fraction of bytes that may be corrupted (evenly spread) and still decode. */
export function recoverableFraction(plan: EccBlock[]): number {
  return Math.min(...plan.map((block) => Math.floor((block.total - block.data) / 2) / block.total));
}

function metaBlock(version: number, dataLen: number): Uint8Array {
  const meta = Uint8Array.of(version, 0, dataLen >> 8, dataLen & 0xff);
  const block = new Uint8Array(META_BLOCK_BYTES);
  block.set(meta, 0);
  block.set(rsEncode(meta, META_PARITY_BYTES), META_DATA_BYTES);
  return block;
}

function blockOffsets(plan: EccBlock[]): number[][] {
  // offsets[b][j] = position inside the body of byte j of block b (round-robin interleave).
  const offsets = plan.map(() => [] as number[]);
  const longest = Math.max(...plan.map((block) => block.total));
  let position = 0;
  for (let j = 0; j < longest; j++) {
    for (let b = 0; b < plan.length; b++) {
      if (j < plan[b].total) offsets[b].push(position++);
    }
  }
  return offsets;
}

export function buildEccBytes(data: Uint8Array, capacityBytes: number, version: number): Uint8Array {
  if (data.length > MAX_DATA_BYTES) {
    throw new Error(`RQR data of ${data.length} bytes exceeds ${MAX_DATA_BYTES}.`);
  }
  const plan = planBlocks(bodyLength(capacityBytes), data.length);
  if (!plan) throw new Error('RQR data does not fit in this grid.');

  const out = new Uint8Array(capacityBytes);
  const meta = metaBlock(version, data.length);
  out.set(meta, 0);
  out.set(meta, capacityBytes - META_BLOCK_BYTES);

  const offsets = blockOffsets(plan);
  let dataOffset = 0;
  plan.forEach((block, b) => {
    const chunk = data.subarray(dataOffset, dataOffset + block.data);
    dataOffset += block.data;
    const encoded = new Uint8Array(block.total);
    encoded.set(chunk, 0);
    encoded.set(rsEncode(chunk, block.total - block.data), block.data);
    encoded.forEach((byte, j) => {
      out[META_BLOCK_BYTES + offsets[b][j]] = byte;
    });
  });

  return out;
}

export type EccReadResult = {
  version: number;
  data: Uint8Array;
  corrected: number;
  recoverable: number;
};

function readMeta(bytes: Uint8Array, start: number, bodyLen: number) {
  try {
    const { data, corrected } = rsDecode(bytes.subarray(start, start + META_BLOCK_BYTES), META_PARITY_BYTES);
    const [version, reserved, hi, lo] = data;
    const dataLen = (hi << 8) | lo;
    const plan = planBlocks(bodyLen, dataLen);
    if (reserved !== 0 || version === 0 || dataLen === 0 || !plan) return null;
    return { version, dataLen, plan, corrected };
  } catch (error) {
    if (error instanceof ReedSolomonError) return null;
    throw error;
  }
}

function readBody(bytes: Uint8Array, plan: EccBlock[]): { data: Uint8Array; corrected: number } {
  const offsets = blockOffsets(plan);
  const data = new Uint8Array(plan.reduce((sum, block) => sum + block.data, 0));
  let dataOffset = 0;
  let corrected = 0;

  plan.forEach((block, b) => {
    const encoded = offsets[b].map((offset) => bytes[META_BLOCK_BYTES + offset]);
    const result = rsDecode(encoded, block.total - block.data);
    data.set(result.data, dataOffset);
    dataOffset += block.data;
    corrected += result.corrected;
  });

  return { data, corrected };
}

/** Reads and error-corrects the byte stream of a v2 code. Throws RqrEccError on failure. */
export function readEccBytes(bytes: Uint8Array, capacityBytes: number): EccReadResult {
  const bodyLen = bodyLength(capacityBytes);
  if (bytes.length < capacityBytes || bodyLen <= 0) {
    throw new RqrEccError('RQR byte stream is too short.', false);
  }

  const metas = [readMeta(bytes, 0, bodyLen), readMeta(bytes, capacityBytes - META_BLOCK_BYTES, bodyLen)];
  const candidates = metas.filter((meta): meta is NonNullable<typeof meta> => meta !== null);
  if (!candidates.length) {
    throw new RqrEccError('No error-corrected RQR header found.', false);
  }

  let lastError: unknown = null;
  const tried = new Set<string>();
  for (const meta of candidates) {
    const key = `${meta.version}:${meta.dataLen}`;
    if (tried.has(key)) continue;
    tried.add(key);
    try {
      const body = readBody(bytes, meta.plan);
      return {
        version: meta.version,
        data: body.data,
        corrected: body.corrected + meta.corrected,
        recoverable: recoverableFraction(meta.plan),
      };
    } catch (error) {
      if (!(error instanceof ReedSolomonError)) throw error;
      lastError = error;
    }
  }

  const reason = lastError instanceof Error ? ` (${lastError.message})` : '';
  throw new RqrEccError(`RQR code is too damaged to repair${reason}.`, true);
}
