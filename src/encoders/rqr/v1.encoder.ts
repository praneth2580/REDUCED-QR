import { colorEncoder } from '../color.encoders';
import { compactCodes, huffmanEncode } from '../huffman.encoders';
import { asciiToBinary, bitsToBytes, bytesToBits, padBits, rgbToHex, uintToBits } from '../utils';
import {
  META_BLOCK_BYTES,
  MIN_ECC_RATIO,
  bodyLength,
  buildEccBytes,
  meetsMinimumEcc,
  planBlocks,
  recoverableFraction,
} from './ecc';
import { countDataCells, getCalibrationMarkerColor, isBorder, isDataCell, v1Info } from './geometry';
import {
  GRID_SIZE_BITS,
  HEADER_LENGTH_BITS,
  PAYLOAD_LENGTH_BITS,
  V1_VERSION,
  V2_VERSION,
  VERSION_BITS,
} from './v1.format';

export { countDataCells, isDataCell };

export class RqrCapacityError extends Error {
  cellsNeeded: number;
  maxCells: number;

  constructor(cellsNeeded: number, maxCells: number) {
    const largest = v1Info.gridSize[v1Info.gridSize.length - 1];
    super(
      `Data is too large to fit in the largest RQR grid (${largest}×${largest}). Needs ${cellsNeeded} cells, ${maxCells} available.`
    );
    this.name = 'RqrCapacityError';
    this.cellsNeeded = cellsNeeded;
    this.maxCells = maxCells;
  }
}

export type RqrEncodeResult = {
  grid: string[][];
  gridSize: number;
  version: number;
  /** Length of the message bitstream before error correction / backup fill. */
  bitLength: number;
  /** Cells holding the message itself. */
  cellsUsed: number;
  cellsAvailable: number;
  /** cellsAvailable / cellsUsed: how much redundancy the code carries. */
  backupLevel: number;
  /** v2 only: fraction of bytes that can be corrupted and still decode. */
  recoverable?: number;
};

const BIT_SIZE = v1Info.bitSize;

function buildBitstream(data: string, gridSize: number, version: number): string {
  const { encoded: payload, freq } = huffmanEncode(data);
  const header = compactCodes(freq);

  if (header.length >= 2 ** HEADER_LENGTH_BITS) {
    throw new Error('Huffman header is too large to encode.');
  }
  if (payload.length >= 2 ** PAYLOAD_LENGTH_BITS) {
    throw new Error('Huffman payload is too large to encode.');
  }

  return (
    uintToBits(version, VERSION_BITS) +
    uintToBits(gridSize, GRID_SIZE_BITS) +
    uintToBits(header.length, HEADER_LENGTH_BITS) +
    asciiToBinary(header) +
    uintToBits(payload.length, PAYLOAD_LENGTH_BITS) +
    payload
  );
}

function tileBits(bits: string, totalLength: number): string {
  if (totalLength < bits.length) {
    throw new Error('Backup fill is shorter than the primary bitstream.');
  }
  if (bits.length === 0) {
    return '0'.repeat(totalLength);
  }
  const repeats = Math.ceil(totalLength / bits.length);
  return bits.repeat(repeats).slice(0, totalLength);
}

function largestCapacityCells(): number {
  return countDataCells(v1Info.gridSize[v1Info.gridSize.length - 1]);
}

function ArrayToGrid(data: string[], gridSize: number): string[][] {
  const grid: string[][] = [];
  let current_data_index = 0;

  for (let x = 0; x < gridSize; x++) {
    grid[x] = [];
    for (let y = 0; y < gridSize; y++) {
      let colorCode = getCalibrationMarkerColor(x, y, gridSize);

      if (!colorCode && isBorder(x, y, gridSize, 1)) colorCode = rgbToHex(255, 255, 255);

      if (!colorCode && current_data_index < data.length) {
        colorCode = data[current_data_index];
        current_data_index++;
      }

      if (!colorCode) colorCode = rgbToHex(0, 0, 0);

      grid[x][y] = colorCode;
    }
  }

  if (current_data_index !== data.length) {
    throw new Error(`Failed to place all data cells (${current_data_index}/${data.length}).`);
  }

  return grid;
}

/** Bytes a grid can carry once its data cells are packed 8 bits per byte. */
export function capacityBytes(gridSize: number): number {
  return Math.floor((countDataCells(gridSize) * BIT_SIZE) / 8);
}

/**
 * Encodes text as an error-corrected (v2) RQR grid. The smallest grid that keeps at least
 * MIN_ECC_RATIO of each block as Reed-Solomon parity is chosen; all remaining space is
 * also parity, so short messages are extremely robust.
 */
export function encode(data: string): RqrEncodeResult {
  if (!data) {
    throw new Error('Cannot encode empty data.');
  }

  // The data length does not depend on the grid size byte, so measure it once.
  const dataLen = bitsToBytes(buildBitstream(data, 0, V2_VERSION)).length;

  for (const gridSize of v1Info.gridSize) {
    const capacity = capacityBytes(gridSize);
    const plan = planBlocks(bodyLength(capacity), dataLen);
    if (!plan || !meetsMinimumEcc(plan)) continue;

    const bitstream = buildBitstream(data, gridSize, V2_VERSION);
    const bytes = buildEccBytes(bitsToBytes(bitstream), capacity, V2_VERSION);
    const cellsAvailable = countDataCells(gridSize);
    const bits = bytesToBits(bytes).padEnd(cellsAvailable * BIT_SIZE, '0');
    const cellsUsed = Math.ceil(bitstream.length / BIT_SIZE);

    return {
      grid: ArrayToGrid(colorEncoder(bits, BIT_SIZE), gridSize),
      gridSize,
      version: V2_VERSION,
      bitLength: bitstream.length,
      cellsUsed,
      cellsAvailable,
      backupLevel: cellsAvailable / cellsUsed,
      recoverable: recoverableFraction(plan),
    };
  }

  const bytesNeeded = Math.ceil(dataLen / (1 - MIN_ECC_RATIO)) + 2 * META_BLOCK_BYTES;
  throw new RqrCapacityError(Math.ceil((bytesNeeded * 8) / BIT_SIZE), largestCapacityCells());
}

/**
 * Original v1 format: the message once, with every spare cell filled by repeated copies.
 * Kept so the decoder can verify codes generated before error correction was added.
 */
export function encodeLegacyV1(data: string): RqrEncodeResult {
  if (!data) {
    throw new Error('Cannot encode empty data.');
  }

  const cellsNeeded = padBits(buildBitstream(data, 0, V1_VERSION), BIT_SIZE).length / BIT_SIZE;
  const gridSize = v1Info.gridSize.find((size) => countDataCells(size) >= cellsNeeded);
  if (gridSize === undefined) {
    throw new RqrCapacityError(cellsNeeded, largestCapacityCells());
  }
  const cellsAvailable = countDataCells(gridSize);

  const primaryBits = padBits(buildBitstream(data, gridSize, V1_VERSION), BIT_SIZE);
  const cellsUsed = primaryBits.length / BIT_SIZE;
  const filledBits = tileBits(primaryBits, cellsAvailable * BIT_SIZE);

  return {
    grid: ArrayToGrid(colorEncoder(filledBits, BIT_SIZE), gridSize),
    gridSize,
    version: V1_VERSION,
    bitLength: primaryBits.length,
    cellsUsed,
    cellsAvailable,
    backupLevel: cellsAvailable / cellsUsed,
  };
}
