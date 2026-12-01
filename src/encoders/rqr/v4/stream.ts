/**
 * v4 data stream: no separate header blocks. The whole data area is Reed-Solomon blocks;
 * inside the protected data sit [length varint][payload][CRC-32][padding]. The grid size
 * and palette come from the format strip, and the protection level is not stored at all:
 * the decoder tries each level's block plan and the CRC confirms the right one.
 * Overhead: 5-7 bytes, versus v3's 24-byte pair of header blocks.
 */
import { RS_MAX_BLOCK, ReedSolomonError, rsDecode, rsEncode } from '../reedsolomon';
import { crc32 } from './crc32';

export const PROTECTION_LEVELS = [
  { name: 'Standard', parity: 0.25 },
  { name: 'Medium', parity: 0.35 },
  { name: 'High', parity: 0.45 },
  { name: 'Maximum', parity: 0.6 },
] as const;

const MIN_PARITY = 4;
const CRC_BYTES = 4;
const PADDING = [0xec, 0x11];

export type StreamBlock = { total: number; data: number };

export class RqrStreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RqrStreamError';
  }
}

function spread(amount: number, parts: number): number[] {
  const base = Math.floor(amount / parts);
  return Array.from({ length: parts }, (_, i) => base + (i < amount % parts ? 1 : 0));
}

/** Block plan for a data area of `capacity` bytes at a protection level. */
export function planStream(capacity: number, level: number): StreamBlock[] | null {
  if (capacity < 12) return null;
  const ratio = PROTECTION_LEVELS[level].parity;
  const totals = spread(capacity, Math.ceil(capacity / RS_MAX_BLOCK));
  const blocks = totals.map((total) => {
    const parity = Math.max(MIN_PARITY, Math.ceil(total * ratio));
    return { total, data: total - parity };
  });
  return blocks.every((b) => b.data > 0) ? blocks : null;
}

const varintLength = (n: number) => (n < 0x80 ? 1 : n < 0x4000 ? 2 : 3);

/** Largest payload (bytes) that fits a data area at a protection level. */
export function payloadCapacity(capacity: number, level: number): number {
  const plan = planStream(capacity, level);
  if (!plan) return 0;
  const data = plan.reduce((sum, b) => sum + b.data, 0);
  let payload = data - CRC_BYTES - 1;
  while (payload > 0 && payload + varintLength(payload) + CRC_BYTES > data) payload--;
  return Math.max(0, payload);
}

export function recoverable(plan: StreamBlock[]): number {
  return Math.min(...plan.map((b) => Math.floor((b.total - b.data) / 2) / b.total));
}

function offsets(plan: StreamBlock[]): number[][] {
  const result = plan.map(() => [] as number[]);
  const longest = Math.max(...plan.map((b) => b.total));
  let position = 0;
  for (let j = 0; j < longest; j++) {
    for (let b = 0; b < plan.length; b++) if (j < plan[b].total) result[b].push(position++);
  }
  return result;
}

export function buildStream(payload: Uint8Array, capacity: number, level: number): Uint8Array {
  const plan = planStream(capacity, level);
  if (!plan || payload.length > payloadCapacity(capacity, level))
    throw new Error('Payload does not fit this grid.');
  const dataLength = plan.reduce((sum, b) => sum + b.data, 0);
  const data = new Uint8Array(dataLength);
  const head: number[] = [];
  let n = payload.length;
  while (n >= 0x80) {
    head.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  head.push(n);
  data.set(head, 0);
  data.set(payload, head.length);
  const crc = crc32(payload);
  const crcAt = head.length + payload.length;
  data.set([crc >>> 24, (crc >>> 16) & 0xff, (crc >>> 8) & 0xff, crc & 0xff], crcAt);
  for (let i = crcAt + CRC_BYTES, k = 0; i < dataLength; i++, k++) data[i] = PADDING[k % 2];

  const out = new Uint8Array(capacity);
  const where = offsets(plan);
  let cursor = 0;
  plan.forEach((block, b) => {
    const chunk = data.subarray(cursor, cursor + block.data);
    cursor += block.data;
    const encoded = new Uint8Array(block.total);
    encoded.set(chunk, 0);
    encoded.set(rsEncode(chunk, block.total - block.data), block.data);
    encoded.forEach((byte, j) => (out[where[b][j]] = byte));
  });
  return out;
}

export type StreamRead = {
  payload: Uint8Array;
  level: number;
  corrected: number;
  recoverable: number;
};

/** Tries each protection level's plan, strongest first; the CRC decides. Throws RqrStreamError if none fits. */
export function readStream(bytes: Uint8Array, capacity: number): StreamRead {
  // Strongest first: a codeword with more parity is also a valid codeword with less, so a
  // weaker plan would "succeed" on a stronger code and misreport the level.
  for (let level = PROTECTION_LEVELS.length - 1; level >= 0; level--) {
    const plan = planStream(capacity, level);
    if (!plan) continue;
    const where = offsets(plan);
    const data: number[] = [];
    let corrected = 0;
    try {
      plan.forEach((block, b) => {
        const result = rsDecode(
          where[b].map((o) => bytes[o]),
          block.total - block.data
        );
        corrected += result.corrected;
        data.push(...result.data);
      });
    } catch (error) {
      if (error instanceof ReedSolomonError) continue;
      throw error;
    }
    let length = 0;
    let scale = 1;
    let i = 0;
    for (; i < 3; i++) {
      length += (data[i] & 0x7f) * scale;
      if (!(data[i] & 0x80)) break;
      scale *= 128;
    }
    const start = i + 1;
    if (start + length + CRC_BYTES > data.length) continue;
    const payload = Uint8Array.from(data.slice(start, start + length));
    const stored =
      ((data[start + length] << 24) |
        (data[start + length + 1] << 16) |
        (data[start + length + 2] << 8) |
        data[start + length + 3]) >>>
      0;
    if (stored !== crc32(payload)) continue;
    return { payload, level, corrected, recoverable: recoverable(plan) };
  }
  throw new RqrStreamError('Too damaged to repair, or not a v4 code.');
}
