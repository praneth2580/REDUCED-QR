/**
 * RQR v4 (experimental): v3's structure with selectable palette density. Detection,
 * geometry, format information, error correction and payload encoding are shared with v3;
 * only the colour layer differs. Meta-block version byte = 4.
 */
import { bytesToBits, hexToRgb, rgbToHex } from '../../utils';
import {
  META_BLOCK_BYTES,
  MIN_ECC_RATIO,
  RqrEccError,
  bodyLength,
  buildEccBytes,
  meetsMinimumEcc,
  planBlocks,
  readEccBytes,
  recoverableFraction,
} from '../ecc';
import { encodeFormatBits } from '../formatInfo';
import { CellKind, SIZES, layoutFor, sizeIndexOf, type Layout } from '../layout';
import { type PayloadMode, decodePayload, encodePayload } from '../payload';
import {
  type CellReader,
  type PixelBuffer,
  type RqrDecodeResult,
  SizeMismatch,
  decodeImageWith,
  nearest,
  readFormat,
  readSymbol,
} from '../decoder';
import { type PaletteSpec, type RGB, expectedColours, paletteFor } from './palette';

export const RQR_V4 = 4;

const DARK = '#000000';
const LIGHT = '#ffffff';

export function layoutV4(size: number, spec: PaletteSpec): Layout {
  return layoutFor(size, spec.block);
}

export function capacityV4(size: number, spec: PaletteSpec): number {
  return Math.floor((layoutV4(size, spec).dataCells.length * spec.bits) / 8);
}

export type V4EncodeResult = {
  grid: string[][];
  gridSize: number;
  version: number;
  palette: PaletteSpec;
  encoding: PayloadMode;
  dataBytes: number;
  capacityBytes: number;
  cellsUsed: number;
  cellsAvailable: number;
  recoverable: number;
  /** Palette index of every data cell, in encoding order (ground truth for testing). */
  dataLabels: number[];
};

export function chooseGridSizeV4(
  payloadBytes: number,
  spec: PaletteSpec
): { size: number; recoverable: number } | null {
  for (const size of SIZES) {
    const plan = planBlocks(bodyLength(capacityV4(size, spec)), payloadBytes);
    if (plan && meetsMinimumEcc(plan)) return { size, recoverable: recoverableFraction(plan) };
  }
  return null;
}

export function encodeV4(text: string, mode: number): V4EncodeResult {
  if (!text) throw new Error('Cannot encode empty data.');
  const spec = paletteFor(mode);
  const payload = encodePayload(text);
  const choice = chooseGridSizeV4(payload.bytes.length, spec);
  if (!choice) {
    const needed = Math.ceil(payload.bytes.length / (1 - MIN_ECC_RATIO)) + 2 * META_BLOCK_BYTES;
    throw new Error(`Too long for v4 ${spec.name} (needs ~${needed} bytes).`);
  }
  const { size, recoverable } = choice;
  const capacity = capacityV4(size, spec);
  const bytes = buildEccBytes(payload.bytes, capacity, RQR_V4);
  const layout = layoutV4(size, spec);
  const formatBits = encodeFormatBits({ sizeIndex: sizeIndexOf(size), paletteMode: spec.mode });
  const hex = spec.colours.map(([r, g, b]) => rgbToHex(r, g, b));
  const blockCells = spec.block.rows * spec.block.cols;
  const bits = bytesToBits(bytes).padEnd(layout.dataCells.length * spec.bits, '0');

  const grid: string[][] = Array.from({ length: size }, () => new Array<string>(size));
  for (let index = 0; index < layout.kinds.length; index++) {
    const row = Math.floor(index / size);
    const col = index % size;
    const info = layout.detail[index];
    const kind = layout.kinds[index];
    if (kind === CellKind.Dark) grid[row][col] = DARK;
    else if (kind === CellKind.Light) grid[row][col] = LIGHT;
    else if (kind === CellKind.Format)
      grid[row][col] = formatBits[info % formatBits.length] ? DARK : LIGHT;
    else if (kind === CellKind.Palette) grid[row][col] = hex[spec.calibration[info % blockCells]];
  }
  const dataLabels = layout.dataCells.map((index, i) => {
    const value = parseInt(bits.slice(i * spec.bits, (i + 1) * spec.bits), 2);
    grid[Math.floor(index / size)][index % size] = hex[value];
    return value;
  });

  return {
    grid,
    gridSize: size,
    version: RQR_V4,
    palette: spec,
    encoding: payload.mode,
    dataBytes: payload.bytes.length,
    capacityBytes: capacity,
    cellsUsed: Math.ceil((payload.bytes.length * 8) / spec.bits),
    cellsAvailable: layout.dataCells.length,
    recoverable,
    dataLabels,
  };
}

// ---------- decoding ----------

const KMEANS_ITERATIONS = 6;
const MIN_CLUSTER_CELLS = 6;
const EQUALIZER_ITERATIONS = 3;

/** Assigns every data cell a palette index: references, tile k-means, then blur equaliser. */
export function classifyCellsV4(
  size: number,
  spec: PaletteSpec,
  cell: CellReader,
  dx = 0,
  dy = 0
): number[] {
  const layout = layoutV4(size, spec);
  const count = spec.colours.length;
  const blockCells = spec.block.rows * spec.block.cols;
  const refs = layout.paletteBlocks.map(([top, left]) =>
    expectedColours(
      spec,
      Array.from({ length: blockCells }, (_, i) =>
        cell(top + Math.floor(i / spec.block.cols), left + (i % spec.block.cols))
      )
    )
  );

  const cells = layout.dataCells.map((index) => {
    const row = Math.floor(index / size);
    const col = index % size;
    const u = (col + 0.5) / size;
    const v = (row + 0.5) / size;
    const w = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
    const expected = Array.from({ length: count }, (_, k) =>
      [0, 1, 2].map(
        (ch) =>
          w[0] * refs[0][k][ch] +
          w[1] * refs[1][k][ch] +
          w[2] * refs[2][k][ch] +
          w[3] * refs[3][k][ch]
      )
    );
    return { row, col, colour: cell(row, col, dx, dy), expected };
  });

  const labels = cells.map((c) => nearest(c.colour, c.expected));
  // More colours means fewer cells per colour per tile, so tiles grow with the palette.
  const tileCells = count <= 8 ? 24 : count <= 16 ? 32 : 48;
  const tiles = Math.max(1, Math.round(size / tileCells));
  const tileOf = (i: number) => Math.min(tiles - 1, Math.floor((i * tiles) / size));
  for (let iteration = 0; iteration < KMEANS_ITERATIONS; iteration++) {
    const sums = new Float64Array(tiles * tiles * count * 3);
    const counts = new Float64Array(tiles * tiles * count);
    cells.forEach((c, i) => {
      const t = (tileOf(c.row) * tiles + tileOf(c.col)) * count + labels[i];
      counts[t]++;
      for (let ch = 0; ch < 3; ch++) sums[t * 3 + ch] += c.colour[ch];
    });
    let changed = 0;
    cells.forEach((c, i) => {
      const base = (tileOf(c.row) * tiles + tileOf(c.col)) * count;
      const centres = c.expected.map((e, k) => {
        const n = counts[base + k];
        return n < MIN_CLUSTER_CELLS ? e : [0, 1, 2].map((ch) => sums[(base + k) * 3 + ch] / n);
      });
      const label = nearest(c.colour, centres);
      if (label !== labels[i]) {
        labels[i] = label;
        changed++;
      }
    });
    if (!changed) break;
  }
  return equalize(size, layout, spec, cells, labels);
}

/** Decision-feedback equaliser (as in v3), generalised to any palette size. */
function equalize(
  size: number,
  layout: Layout,
  spec: PaletteSpec,
  cells: Array<{ row: number; col: number; colour: RGB; expected: number[][] }>,
  labels: number[]
): number[] {
  const count = spec.colours.length;
  const blockCells = spec.block.rows * spec.block.cols;
  const dataAt = new Int32Array(size * size).fill(-1);
  layout.dataCells.forEach((index, i) => (dataAt[index] = i));
  const result = labels.slice();

  for (let iteration = 0; iteration < EQUALIZER_ITERATIONS; iteration++) {
    const sums = new Float64Array(count * 3);
    const counts = new Float64Array(count);
    cells.forEach((c, i) => {
      counts[result[i]]++;
      for (let ch = 0; ch < 3; ch++) sums[result[i] * 3 + ch] += c.colour[ch];
    });
    // Colours absent from the data fall back to their average reference.
    const centres = Array.from({ length: count }, (_, k) =>
      counts[k]
        ? [0, 1, 2].map((ch) => sums[k * 3 + ch] / counts[k])
        : [0, 1, 2].map((ch) => cells.reduce((s, c) => s + c.expected[k][ch], 0) / cells.length)
    );
    const estimate = (row: number, col: number): number[] | null => {
      if (row < 0 || col < 0 || row >= size || col >= size) return centres[count - 1];
      const index = row * size + col;
      if (dataAt[index] >= 0) return centres[result[dataAt[index]]];
      const kind = layout.kinds[index];
      if (kind === CellKind.Dark) return centres[0];
      if (kind === CellKind.Light) return centres[count - 1];
      if (kind === CellKind.Palette)
        return centres[spec.calibration[layout.detail[index] % blockCells]];
      return null;
    };
    const neighbourMean = cells.map((c) => {
      const around = [
        estimate(c.row - 1, c.col),
        estimate(c.row + 1, c.col),
        estimate(c.row, c.col - 1),
        estimate(c.row, c.col + 1),
      ].filter((x): x is number[] => x !== null);
      return [0, 1, 2].map(
        (ch) => around.reduce((sum, x) => sum + x[ch], 0) / Math.max(1, around.length)
      );
    });
    let num = 0;
    let den = 0;
    cells.forEach((c, i) => {
      const own = centres[result[i]];
      for (let ch = 0; ch < 3; ch++) {
        const d = neighbourMean[i][ch] - own[ch];
        num += (c.colour[ch] - own[ch]) * d;
        den += d * d;
      }
    });
    const beta = den > 0 ? Math.max(0, Math.min(0.45, num / den)) : 0;
    if (beta < 0.02) return result;
    let changed = 0;
    cells.forEach((c, i) => {
      const options = centres.map((own) =>
        [0, 1, 2].map((ch) => (1 - beta) * own[ch] + beta * neighbourMean[i][ch])
      );
      const label = nearest(c.colour, options);
      if (label !== result[i]) {
        result[i] = label;
        changed++;
      }
    });
    if (!changed) break;
  }
  return result;
}

export type V4DecodeResult = {
  text: string;
  version: number;
  gridSize: number;
  palette: PaletteSpec;
  encoding: PayloadMode;
  cellsUsed: number;
  cellsAvailable: number;
  corrected: number;
  recoverable: number;
};

/** Reads the format to learn the palette, classifies cells, repairs and decodes. */
export function readSymbolV4(size: number, cell: CellReader, dx = 0, dy = 0): V4DecodeResult {
  const format = readFormat(size, cell);
  if (!format) throw new Error('Could not read the RQR format information.');
  if (format.info.sizeIndex !== sizeIndexOf(size))
    throw new SizeMismatch(SIZES[format.info.sizeIndex]);
  const spec = paletteFor(format.info.paletteMode);
  const labels = classifyCellsV4(size, spec, cell, dx, dy);
  const capacity = capacityV4(size, spec);
  const bytes = new Uint8Array(capacity);
  let bit = 0;
  for (const label of labels) {
    for (let b = spec.bits - 1; b >= 0 && bit < capacity * 8; b--, bit++) {
      if ((label >> b) & 1) bytes[bit >> 3] |= 0x80 >> (bit & 7);
    }
  }
  const ecc = readEccBytes(bytes, capacity);
  if (ecc.version !== RQR_V4)
    throw new RqrEccError(`Not a v4 code (version ${ecc.version}).`, true);
  const { text, mode } = decodePayload(ecc.data);
  return {
    text,
    version: RQR_V4,
    gridSize: size,
    palette: spec,
    encoding: mode,
    cellsUsed: Math.ceil((ecc.data.length * 8) / spec.bits),
    cellsAvailable: labels.length,
    corrected: ecc.corrected,
    recoverable: ecc.recoverable,
  };
}

export function decodeFromGridV4(grid: string[][]): V4DecodeResult {
  const cell: CellReader = (row, col) => {
    const { r, g, b } = hexToRgb(grid[row][col]);
    return [r, g, b];
  };
  return readSymbolV4(grid.length, cell);
}

export function decodeFromImageDataV4(image: PixelBuffer): V4DecodeResult {
  return decodeImageWith(image, readSymbolV4);
}

/** A decode result from any format, labelled with the format it was. */
export type AnyDecodeResult = RqrDecodeResult & { formatLabel: string };

/**
 * Reads any RQR symbol — v3 or v4 with any palette — in one detection pass: the v4 reader
 * learns the palette from the format strip; an 8-colour code whose meta block says
 * version 3 is then read by the v3 reader.
 */
export function readAnySymbol(size: number, cell: CellReader, dx = 0, dy = 0): AnyDecodeResult {
  try {
    const result = readSymbolV4(size, cell, dx, dy);
    return { ...result, formatLabel: `v4 · ${result.palette.name}` };
  } catch (error) {
    if (!(error instanceof RqrEccError) || !/version 3\)/.test(error.message)) throw error;
    return { ...readSymbol(size, cell, dx, dy), formatLabel: 'v3 · 8 colours' };
  }
}

export function decodeAnyImage(image: PixelBuffer): AnyDecodeResult {
  return decodeImageWith(image, readAnySymbol);
}
