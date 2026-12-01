import qrcode from 'qrcode-generator';
import {
  RqrCapacityError,
  chooseGridSize,
  encode,
  type RqrEncodeResult,
} from '../encoders/rqr/encoder';
import { encodePayload } from '../encoders/rqr/payload';
import { QUIET_ZONE_CELLS } from '../encoders/rqr/render';
import { QR_BYTE_CAPACITY } from './qrCapacity';

/** QR's required quiet zone (ISO/IEC 18004), in modules. */
export const QR_QUIET_ZONE = 4;
/** QR error-correction level used for the comparison: M recovers about 15% of codewords. */
export const QR_LEVEL = 'M' as const;
export const QR_RECOVERY = 0.15;

qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

export type QrResult =
  | { ok: true; matrix: boolean[][]; version: number; size: number; bytes: number }
  | { ok: false; error: string; bytes: number };

export type RqrResult = ({ ok: true } & RqrEncodeResult) | { ok: false; error: string };

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Encodes text as a standard QR Code (byte mode, level M), like any QR generator. */
export function makeQr(text: string): QrResult {
  const bytes = utf8Length(text);
  const max = QR_BYTE_CAPACITY[QR_LEVEL][39];
  if (bytes > max)
    return { ok: false, error: `Too long for QR (${bytes} bytes; max ${max})`, bytes };
  try {
    const qr = qrcode(0, QR_LEVEL);
    qr.addData(text, 'Byte');
    qr.make();
    const size = qr.getModuleCount();
    const matrix = Array.from({ length: size }, (_, row) =>
      Array.from({ length: size }, (_, col) => qr.isDark(row, col))
    );
    return { ok: true, matrix, version: (size - 17) / 4, size, bytes };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'QR encoding failed',
      bytes,
    };
  }
}

export function makeRqr(text: string): RqrResult {
  try {
    return { ok: true, ...encode(text) };
  } catch (error) {
    if (error instanceof RqrCapacityError) return { ok: false, error: 'Too long for RQR' };
    return { ok: false, error: error instanceof Error ? error.message : 'RQR encoding failed' };
  }
}

/** Side length in cells including each format's quiet zone: what you actually print. */
export const qrPrintedSide = (size: number) => size + 2 * QR_QUIET_ZONE;
export const rqrPrintedSide = (size: number) => size + 2 * QUIET_ZONE_CELLS;

export type CurvePoint = { chars: number; rqr: number | null; qr: number | null };

/** Smallest QR version (1-40) holding `bytes` at the comparison level, as a grid side. */
export function qrSideFor(bytes: number): number | null {
  const version = QR_BYTE_CAPACITY[QR_LEVEL].findIndex((capacity) => capacity >= bytes) + 1;
  return version ? 17 + 4 * version : null;
}

/**
 * Printed side length (cells, quiet zone included) of each format for growing prefixes of
 * `sample`. RQR depends on how well the text compresses, so the sample matters.
 */
export function capacityCurve(sample: string, maxChars: number, points = 90): CurvePoint[] {
  const curve: CurvePoint[] = [];
  for (let i = 1; i <= points; i++) {
    const chars = Math.max(1, Math.round((maxChars * i) / points));
    const text = sample.slice(0, chars);
    const rqr = chooseGridSize(encodePayload(text).bytes.length);
    const qr = qrSideFor(utf8Length(text));
    curve.push({
      chars,
      rqr: rqr ? rqrPrintedSide(rqr.size) : null,
      qr: qr ? qrPrintedSide(qr) : null,
    });
  }
  // Add the exact point where QR runs out, so its end isn't lost between samples.
  const qrMax = QR_BYTE_CAPACITY[QR_LEVEL][39];
  let lo = 1;
  let hi = Math.min(maxChars, sample.length);
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (utf8Length(sample.slice(0, mid)) <= qrMax) lo = mid;
    else hi = mid - 1;
  }
  if (lo < maxChars && !curve.some((p) => p.chars === lo)) {
    const text = sample.slice(0, lo);
    const rqr = chooseGridSize(encodePayload(text).bytes.length);
    const qr = qrSideFor(utf8Length(text));
    curve.push({
      chars: lo,
      rqr: rqr ? rqrPrintedSide(rqr.size) : null,
      qr: qr ? qrPrintedSide(qr) : null,
    });
    curve.sort((a, b) => a.chars - b.chars);
  }
  return curve;
}

/** A QR matrix as cell colours, for drawing with the same renderer as RQR. */
export const qrCells = (matrix: boolean[][]) =>
  matrix.map((row) => row.map((dark) => (dark ? '#000000' : '#ffffff')));
