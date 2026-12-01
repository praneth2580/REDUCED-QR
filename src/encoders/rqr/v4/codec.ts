/**
 * RQR v4 (experimental). Shares detection, geometry, format strip and Reed-Solomon with
 * v3, and changes:
 *   - palette density: 8, 16 or 64 colours (format strip's palette field);
 *   - no header blocks: one protected stream [length][payload][CRC-32][padding] fills the
 *     data area (see stream.ts), at a protection level the encoder chooses;
 *   - a dictionary payload mode for links, Wi-Fi and contact strings (payload4.ts);
 *   - an optional compact layout with two finders instead of three (layout4.ts).
 */
import { hexToRgb, rgbToHex } from '../../utils';
import { decodeFormatSoft, encodeFormatBits } from '../formatInfo';
import { CellKind, SIZES, sizeIndexOf, type Layout } from '../layout';
import {
  type CellReader,
  type PixelBuffer,
  type RqrDecodeResult,
  SizeMismatch,
  decodeImageWith,
  luma,
  nearest,
  readSymbol,
} from '../decoder';
import { decodeCompactWith } from './compact';
import { type FinderLayout, layoutV4 } from './layout4';
import { type PaletteSpec, type RGB, PALETTES, expectedColours, paletteFor } from './palette';
import { type PayloadModeV4, decodePayloadV4, encodePayloadV4 } from './payload4';
import {
  PROTECTION_LEVELS,
  RqrStreamError,
  buildStream,
  payloadCapacity,
  planStream,
  readStream,
  recoverable as planRecoverable,
} from './stream';

export { layoutV4 };
export type { FinderLayout };

export const RQR_V4 = 4;

const DARK = '#000000';
const LIGHT = '#ffffff';

export function capacityV4(size: number, spec: PaletteSpec, finders: FinderLayout = 3): number {
  return Math.floor((layoutV4(size, spec.block, finders).dataCells.length * spec.bits) / 8);
}

export type V4Options = {
  /** Palette mode: 0 = 8, 1 = 16, 2 = 64 colours. */
  mode: number;
  /** Minimum protection level (index into PROTECTION_LEVELS); raised when the grid has room. */
  protection?: number;
  /** 3 finders (default) or the compact 2-finder layout. */
  finders?: FinderLayout;
};

export type V4EncodeResult = {
  grid: string[][];
  gridSize: number;
  version: number;
  palette: PaletteSpec;
  finders: FinderLayout;
  /** Protection level actually used (≥ the requested minimum). */
  level: number;
  encoding: PayloadModeV4;
  dataBytes: number;
  capacityBytes: number;
  cellsUsed: number;
  cellsAvailable: number;
  recoverable: number;
  /** Palette index of every data cell, in encoding order (ground truth for testing). */
  dataLabels: number[];
};

function sizeFits(size: number, spec: PaletteSpec, finders: FinderLayout): boolean {
  try {
    layoutV4(size, spec.block, finders);
    return true;
  } catch {
    return false;
  }
}

/** Smallest grid holding `payloadBytes` at the minimum level, and the highest level that still fits it. */
export function chooseGridV4(
  payloadBytes: number,
  spec: PaletteSpec,
  finders: FinderLayout,
  minLevel = 0
) {
  for (const size of SIZES) {
    if (!sizeFits(size, spec, finders)) continue;
    const capacity = capacityV4(size, spec, finders);
    if (payloadCapacity(capacity, minLevel) < payloadBytes) continue;
    let level = minLevel;
    while (
      level + 1 < PROTECTION_LEVELS.length &&
      payloadCapacity(capacity, level + 1) >= payloadBytes
    )
      level++;
    const plan = planStream(capacity, level);
    return { size, level, capacity, recoverable: plan ? planRecoverable(plan) : 0 };
  }
  return null;
}

export function encodeV4(text: string, options: V4Options | number): V4EncodeResult {
  const opts: V4Options = typeof options === 'number' ? { mode: options } : options;
  if (!text) throw new Error('Cannot encode empty data.');
  const spec = paletteFor(opts.mode);
  const finders = opts.finders ?? 3;
  const payload = encodePayloadV4(text);
  const choice = chooseGridV4(payload.bytes.length, spec, finders, opts.protection ?? 0);
  if (!choice) {
    throw new Error(
      `Too long for v4 ${spec.name} at ${PROTECTION_LEVELS[opts.protection ?? 0].name} protection.`
    );
  }
  const { size, level, capacity } = choice;
  const bytes = buildStream(payload.bytes, capacity, level);
  const layout = layoutV4(size, spec.block, finders);
  const formatBits = encodeFormatBits({ sizeIndex: sizeIndexOf(size), paletteMode: spec.mode });
  const hex = spec.colours.map(([r, g, b]) => rgbToHex(r, g, b));
  const blockCells = spec.block.rows * spec.block.cols;
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  bits = bits.padEnd(layout.dataCells.length * spec.bits, '0');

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
    finders,
    level,
    encoding: payload.mode,
    dataBytes: payload.bytes.length,
    capacityBytes: capacity,
    cellsUsed: Math.ceil((payload.bytes.length * 8) / spec.bits),
    cellsAvailable: layout.dataCells.length,
    recoverable: choice.recoverable,
    dataLabels,
  };
}

// ---------- decoding ----------

const KMEANS_ITERATIONS = 6;
const MIN_CLUSTER_CELLS = 6;
const EQUALIZER_ITERATIONS = 3;

/** Format strip for a v4 layout (positions differ in the compact layout). */
function readFormatV4(layout: Layout, cell: CellReader) {
  const darkRef = [cell(3, 3), cell(2, 2), cell(4, 4)].map(luma).sort((a, b) => a - b)[1];
  const lightRef = [cell(1, 3), cell(3, 1), cell(5, 3), cell(3, 5)]
    .map(luma)
    .sort((a, b) => a - b)[2];
  if (lightRef - darkRef < 20) return null;
  const threshold = (darkRef + lightRef) / 2;
  const half = (lightRef - darkRef) / 2;
  const copies = layout.formatCells.map((cells) =>
    cells.map(([r, c]) => Math.max(-1, Math.min(1, (threshold - luma(cell(r, c))) / half)))
  );
  return (
    decodeFormatSoft(copies, 3) ??
    decodeFormatSoft([copies[0]], 0.6) ??
    decodeFormatSoft([copies[1]], 0.6)
  );
}

export function classifyCellsV4(
  size: number,
  spec: PaletteSpec,
  cell: CellReader,
  dx = 0,
  dy = 0,
  layout: Layout = layoutV4(size, spec.block, 3)
): number[] {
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
  finders: FinderLayout;
  level: number;
  encoding: PayloadModeV4;
  cellsUsed: number;
  cellsAvailable: number;
  corrected: number;
  recoverable: number;
};

/** Reads the format to learn the palette, classifies cells, repairs (trying each protection plan) and decodes. */
export function readSymbolV4(
  size: number,
  cell: CellReader,
  dx = 0,
  dy = 0,
  finders: FinderLayout = 3
): V4DecodeResult {
  const format = readFormatV4(layoutV4(size, PALETTES[0].block, finders), cell);
  if (!format) throw new Error('Could not read the RQR format information.');
  if (format.info.sizeIndex !== sizeIndexOf(size))
    throw new SizeMismatch(SIZES[format.info.sizeIndex]);
  const spec = paletteFor(format.info.paletteMode);
  const layout = layoutV4(size, spec.block, finders);
  const labels = classifyCellsV4(size, spec, cell, dx, dy, layout);
  const capacity = capacityV4(size, spec, finders);
  const bytes = new Uint8Array(capacity);
  let bit = 0;
  for (const label of labels) {
    for (let b = spec.bits - 1; b >= 0 && bit < capacity * 8; b--, bit++) {
      if ((label >> b) & 1) bytes[bit >> 3] |= 0x80 >> (bit & 7);
    }
  }
  const stream = readStream(bytes, capacity);
  const { text, mode } = decodePayloadV4(stream.payload);
  return {
    text,
    version: RQR_V4,
    gridSize: size,
    palette: spec,
    finders,
    level: stream.level,
    encoding: mode,
    cellsUsed: Math.ceil((stream.payload.length * 8) / spec.bits),
    cellsAvailable: labels.length,
    corrected: stream.corrected,
    recoverable: stream.recoverable,
  };
}

const compactLayout = (size: number) => layoutV4(size, PALETTES[0].block, 2);

export function decodeFromGridV4(grid: string[][]): V4DecodeResult {
  const cell: CellReader = (row, col) => {
    const { r, g, b } = hexToRgb(grid[row][col]);
    return [r, g, b];
  };
  try {
    return readSymbolV4(grid.length, cell, 0, 0, 3);
  } catch (error) {
    try {
      return readSymbolV4(grid.length, cell, 0, 0, 2);
    } catch {
      throw error;
    }
  }
}

/** Three-finder codes first, then compact two-finder codes. */
export function decodeFromImageDataV4(image: PixelBuffer): V4DecodeResult {
  try {
    return decodeImageWith(image, (s, c, dx, dy) => readSymbolV4(s, c, dx, dy, 3));
  } catch (error) {
    try {
      return decodeCompactWith(
        image,
        (s, c, dx, dy) => readSymbolV4(s, c, dx, dy, 2),
        compactLayout
      );
    } catch {
      throw error;
    }
  }
}

/** A decode result from any format, labelled with the format it was. */
export type AnyDecodeResult = Omit<RqrDecodeResult, 'encoding'> & {
  encoding: number;
  formatLabel: string;
};

const v4Label = (r: V4DecodeResult) =>
  `v4 · ${r.palette.name}${r.finders === 2 ? ' · 2 finders' : ''} · ${PROTECTION_LEVELS[r.level].name}`;

/**
 * Reads any RQR symbol — v3, or v4 with any palette, protection or finder layout. A
 * three-finder code that no v4 protection plan decodes is handed to the v3 reader.
 */
export function readAnySymbol(size: number, cell: CellReader, dx = 0, dy = 0): AnyDecodeResult {
  try {
    const result = readSymbolV4(size, cell, dx, dy, 3);
    return { ...result, formatLabel: v4Label(result) };
  } catch (error) {
    if (!(error instanceof RqrStreamError)) throw error;
    return { ...readSymbol(size, cell, dx, dy), formatLabel: 'v3 · 8 colours' };
  }
}

export function decodeAnyImage(image: PixelBuffer): AnyDecodeResult {
  try {
    return decodeImageWith(image, readAnySymbol);
  } catch (error) {
    try {
      const result = decodeCompactWith(
        image,
        (s, c, dx, dy) => readSymbolV4(s, c, dx, dy, 2),
        compactLayout
      );
      return { ...result, formatLabel: v4Label(result) };
    } catch {
      throw error;
    }
  }
}
