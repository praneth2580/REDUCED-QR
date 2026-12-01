import { bytesToBits, rgbToHex } from '../utils';
import { META_BLOCK_BYTES, MIN_ECC_RATIO, bodyLength, buildEccBytes, meetsMinimumEcc, planBlocks, recoverableFraction } from './ecc';
import { encodeFormatBits } from './formatInfo';
import { BITS_PER_CELL, CellKind, PALETTE, SIZES, capacityBytes, layoutFor, sizeIndexOf } from './layout';
import { type PayloadMode, encodePayload } from './payload';

/** Format version stored in the error-corrected meta block. */
export const RQR_VERSION = 3;
/** Palette mode stored in the format information: 8 colours. */
export const PALETTE_MODE_8 = 0;

const DARK = '#000000';
const LIGHT = '#ffffff';

export class RqrCapacityError extends Error {
  bytesNeeded: number;
  maxBytes: number;

  constructor(bytesNeeded: number, maxBytes: number) {
    const largest = SIZES[SIZES.length - 1];
    super(
      `Data is too large for the largest RQR grid (${largest}×${largest}): needs about ${bytesNeeded} bytes, ${maxBytes} available.`
    );
    this.name = 'RqrCapacityError';
    this.bytesNeeded = bytesNeeded;
    this.maxBytes = maxBytes;
  }
}

export type RqrEncodeResult = {
  grid: string[][];
  gridSize: number;
  version: number;
  /** How the text was packed (plain or compressed). */
  encoding: PayloadMode;
  /** Payload bytes before error correction. */
  dataBytes: number;
  /** Data cells holding the payload itself. */
  cellsUsed: number;
  /** All data cells (payload + error correction). */
  cellsAvailable: number;
  /** Fraction of bytes that can be damaged and still decode. */
  recoverable: number;
};

/** Paints a full symbol: function patterns, format info, palette and data cells. */
export function paintSymbol(size: number, bytes: Uint8Array): string[][] {
  const layout = layoutFor(size);
  const formatBits = encodeFormatBits({ sizeIndex: sizeIndexOf(size), paletteMode: PALETTE_MODE_8 });
  const bits = bytesToBits(bytes).padEnd(layout.dataCells.length * BITS_PER_CELL, '0');
  const palette = PALETTE.map(([r, g, b]) => rgbToHex(r, g, b));

  const grid: string[][] = Array.from({ length: size }, () => new Array<string>(size));
  for (let index = 0; index < layout.kinds.length; index++) {
    const row = Math.floor(index / size);
    const col = index % size;
    const info = layout.detail[index];
    switch (layout.kinds[index]) {
      case CellKind.Dark:
        grid[row][col] = DARK;
        break;
      case CellKind.Light:
        grid[row][col] = LIGHT;
        break;
      case CellKind.Format:
        grid[row][col] = formatBits[info % formatBits.length] ? DARK : LIGHT;
        break;
      case CellKind.Palette:
        grid[row][col] = palette[info % 8];
        break;
      default:
        break;
    }
  }
  layout.dataCells.forEach((index, i) => {
    const value = parseInt(bits.slice(i * BITS_PER_CELL, (i + 1) * BITS_PER_CELL), 2);
    grid[Math.floor(index / size)][index % size] = palette[value];
  });
  return grid;
}

/**
 * Encodes text as an RQR v3 symbol: the payload in its smallest mode, wrapped in
 * Reed-Solomon error correction, in the smallest grid that keeps at least MIN_ECC_RATIO
 * of every block as parity. Spare space also becomes parity.
 */
/**
 * The smallest grid that holds `payloadBytes` with at least MIN_ECC_RATIO parity per block,
 * or null if even the largest grid is too small. Cheap: no symbol is painted.
 */
export function chooseGridSize(payloadBytes: number): { size: number; recoverable: number } | null {
  for (const size of SIZES) {
    const plan = planBlocks(bodyLength(capacityBytes(size)), payloadBytes);
    if (plan && meetsMinimumEcc(plan)) return { size, recoverable: recoverableFraction(plan) };
  }
  return null;
}

export function encode(text: string): RqrEncodeResult {
  if (!text) throw new Error('Cannot encode empty data.');
  const payload = encodePayload(text);
  const choice = chooseGridSize(payload.bytes.length);
  if (!choice) {
    const largest = capacityBytes(SIZES[SIZES.length - 1]);
    const needed = Math.ceil(payload.bytes.length / (1 - MIN_ECC_RATIO)) + 2 * META_BLOCK_BYTES;
    throw new RqrCapacityError(needed, largest);
  }

  const { size, recoverable } = choice;
  const bytes = buildEccBytes(payload.bytes, capacityBytes(size), RQR_VERSION);
  return {
    grid: paintSymbol(size, bytes),
    gridSize: size,
    version: RQR_VERSION,
    encoding: payload.mode,
    dataBytes: payload.bytes.length,
    cellsUsed: Math.ceil((payload.bytes.length * 8) / BITS_PER_CELL),
    cellsAvailable: layoutFor(size).dataCells.length,
    recoverable,
  };
}
