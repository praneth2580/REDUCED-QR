import { hexToRgb } from '../utils';
import { RqrEccError, readEccBytes } from './ecc';
import { RQR_VERSION, PALETTE_MODE_8 } from './encoder';
import { decodeFormatSoft } from './formatInfo';
import {
  type FinderTriple,
  type PixelBuffer,
  type Point,
  type Transform,
  affine,
  binarize,
  findAlignment,
  findFinderCandidates,
  finderEdge,
  fitAffine,
  fitHomography,
  selectFinderTriples,
} from './detect';
import { BITS_PER_CELL, CellKind, MIN_SIZE, SIZES, capacityBytes, layoutFor, sizeIndexOf } from './layout';
import { type PayloadMode, decodePayload } from './payload';

export type { PixelBuffer };

export type RqrDecodeResult = {
  text: string;
  version: number;
  gridSize: number;
  encoding: PayloadMode;
  /** Data cells holding the payload itself. */
  cellsUsed: number;
  /** All data cells (payload + error correction). */
  cellsAvailable: number;
  /** Fraction of bytes that could be damaged and still decode. */
  recoverable: number;
  /** Bytes Reed-Solomon repaired while decoding. */
  corrected: number;
};

export type RGB = [number, number, number];

/** Reads cell colours for a symbol of a given size. dx/dy shift the sample within the cell. */
export type CellReader = (row: number, col: number, dx?: number, dy?: number) => RGB;

export const luma = ([r, g, b]: RGB) => 0.299 * r + 0.587 * g + 0.114 * b;

/** Side of a colour-calibration tile, in cells. */
const LEVEL_TILE_CELLS = 24;
const KMEANS_ITERATIONS = 6;
/** A tile's cluster mean replaces the reference only with this many cells behind it. */
const MIN_CLUSTER_CELLS = 6;
const EQUALIZER_ITERATIONS = 3;
/** Alignment patterns beyond this row and column are off the finder edges (perspective-safe). */
const INTERIOR_FROM = 10;

export function nearest(colour: ArrayLike<number>, centres: ArrayLike<number>[]): number {
  let best = 0;
  let bestDistance = Infinity;
  for (let k = 0; k < centres.length; k++) {
    const d = (colour[0] - centres[k][0]) ** 2 + (colour[1] - centres[k][1]) ** 2 + (colour[2] - centres[k][2]) ** 2;
    if (d < bestDistance) {
      bestDistance = d;
      best = k;
    }
  }
  return best;
}

// ---------- reading a symbol, independent of where the colours come from ----------

export function readFormat(size: number, cell: CellReader): ReturnType<typeof decodeFormatSoft> {
  const layout = layoutFor(size);
  // Black/white references from the top-left finder: its core is dark, its ring light.
  const darkRef = [cell(3, 3), cell(2, 2), cell(4, 4)].map(luma).sort((a, b) => a - b)[1];
  const lightRef = [cell(1, 3), cell(3, 1), cell(5, 3), cell(3, 5)].map(luma).sort((a, b) => a - b)[2];
  if (lightRef - darkRef < 20) return null;
  const threshold = (darkRef + lightRef) / 2;
  const half = (lightRef - darkRef) / 2;
  // Confidence that each cell is dark, from -1 (clearly light) to 1 (clearly dark).
  const copies = layout.formatCells.map((cells) =>
    cells.map(([r, c]) => Math.max(-1, Math.min(1, (threshold - luma(cell(r, c))) / half)))
  );
  // Both copies together, then each alone (under strong perspective the far copy can be
  // badly misread; the copy beside the top-left finder is the most reliable).
  // A single 15-bit copy only gets near-exact acceptance: about half of all random 15-bit
  // words lie within 2 bits of some valid word, so a looser match would "read" garbage.
  return decodeFormatSoft(copies, 3) ?? decodeFormatSoft([copies[0]], 0.6) ?? decodeFormatSoft([copies[1]], 0.6);
}

/**
 * Assigns each data cell (in encoding order) one of the 8 palette colours.
 * Exported for diagnostics and tests.
 */
export function classifyCells(size: number, cell: CellReader, dx = 0, dy = 0): number[] {
  const layout = layoutFor(size);
  // Palette references: each of the 8 colours measured near all four corners.
  const refs = layout.paletteBlocks.map(([top, left]) =>
    Array.from({ length: 8 }, (_, colour) => cell(top + (colour >> 2), left + (colour & 3)))
  );

  // Expected colour of each palette entry at every data cell: the four corner references,
  // interpolated to the cell's position so uneven light (glare, vignetting) is compensated.
  const cells = layout.dataCells.map((index) => {
    const row = Math.floor(index / size);
    const col = index % size;
    const u = (col + 0.5) / size;
    const v = (row + 0.5) / size;
    const w = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
    const expected = Array.from({ length: 8 }, (_, k) =>
      [0, 1, 2].map((ch) => w[0] * refs[0][k][ch] + w[1] * refs[1][k][ch] + w[2] * refs[2][k][ch] + w[3] * refs[3][k][ch])
    );
    return { row, col, colour: cell(row, col, dx, dy), expected };
  });

  // The palette cells sit next to each other, so blur mixes each with its neighbours and
  // biases the references (black picks up blue, white picks up green...). Data cells blur
  // against random neighbours, so their average appearance per colour is unbiased. Refine:
  // label cells with the references, then move each colour's centre to the mean of the
  // cells labelled with it, per tile, and relabel (k-means seeded by the palette).
  const labels = cells.map((c) => nearest(c.colour, c.expected));
  const tiles = Math.max(1, Math.round(size / LEVEL_TILE_CELLS));
  const tileOf = (i: number) => Math.min(tiles - 1, Math.floor((i * tiles) / size));
  for (let iteration = 0; iteration < KMEANS_ITERATIONS; iteration++) {
    const sums = new Float64Array(tiles * tiles * 8 * 3);
    const counts = new Float64Array(tiles * tiles * 8);
    cells.forEach((c, i) => {
      const t = (tileOf(c.row) * tiles + tileOf(c.col)) * 8 + labels[i];
      counts[t]++;
      for (let ch = 0; ch < 3; ch++) sums[t * 3 + ch] += c.colour[ch];
    });
    let changed = 0;
    cells.forEach((c, i) => {
      const base = (tileOf(c.row) * tiles + tileOf(c.col)) * 8;
      // Shift each reference by how far this tile's cluster mean sits from the
      // reference itself (only where the tile has enough cells of that colour).
      const centres = c.expected.map((e, k) => {
        const n = counts[base + k];
        if (n < MIN_CLUSTER_CELLS) return e;
        return [0, 1, 2].map((ch) => sums[(base + k) * 3 + ch] / n);
      });
      const label = nearest(c.colour, centres);
      if (label !== labels[i]) {
        labels[i] = label;
        changed++;
      }
    });
    if (!changed) break;
  }
  return equalize(size, layout, cells, labels);
}

/**
 * Blur makes each measured cell partly its neighbours' colour. Model each channel as
 *   measured = (1 - β) · own + β · (mean of the 4 neighbours)
 * fit β from the current labels by least squares, then relabel each cell with its
 * neighbours' estimated contribution taken into account (a decision-feedback equaliser).
 */
function equalize(
  size: number,
  layout: ReturnType<typeof layoutFor>,
  cells: Array<{ row: number; col: number; colour: RGB }>,
  labels: number[]
): number[] {
  const dataAt = new Int32Array(size * size).fill(-1);
  layout.dataCells.forEach((index, i) => (dataAt[index] = i));
  const result = labels.slice();

  for (let iteration = 0; iteration < EQUALIZER_ITERATIONS; iteration++) {
    // Typical measured colour of each label (the cluster centre).
    const sums = new Float64Array(8 * 3);
    const counts = new Float64Array(8);
    cells.forEach((c, i) => {
      counts[result[i]]++;
      for (let ch = 0; ch < 3; ch++) sums[result[i] * 3 + ch] += c.colour[ch];
    });
    if (counts.some((n) => n === 0)) return result;
    const centre = (k: number) => [0, 1, 2].map((ch) => sums[k * 3 + ch] / counts[k]);
    const centres = Array.from({ length: 8 }, (_, k) => centre(k));

    // Estimated colour of any cell: data cells by label, function cells by their kind.
    const estimate = (row: number, col: number): number[] | null => {
      if (row < 0 || col < 0 || row >= size || col >= size) return centres[7]; // quiet zone is white
      const index = row * size + col;
      const kind = layout.kinds[index];
      if (dataAt[index] >= 0) return centres[result[dataAt[index]]];
      if (kind === CellKind.Dark) return centres[0];
      if (kind === CellKind.Light) return centres[7];
      if (kind === CellKind.Palette) return centres[layout.detail[index] % 8];
      return null; // format cells: unknown here
    };
    const neighbourMean = cells.map((c) => {
      const around = [estimate(c.row - 1, c.col), estimate(c.row + 1, c.col), estimate(c.row, c.col - 1), estimate(c.row, c.col + 1)].filter(
        (x): x is number[] => x !== null
      );
      return [0, 1, 2].map((ch) => around.reduce((sum, x) => sum + x[ch], 0) / Math.max(1, around.length));
    });

    // Least-squares β: (measured - own) = β · (neighbours - own).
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
      const options = centres.map((own) => [0, 1, 2].map((ch) => (1 - beta) * own[ch] + beta * neighbourMean[i][ch]));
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

export function readSymbol(size: number, cell: CellReader, dx = 0, dy = 0): RqrDecodeResult {
  const layout = layoutFor(size);
  const format = readFormat(size, cell);
  if (!format) throw new Error('Could not read the RQR format information.');
  if (format.info.sizeIndex !== sizeIndexOf(size)) {
    throw new SizeMismatch(SIZES[format.info.sizeIndex]);
  }
  if (format.info.paletteMode !== PALETTE_MODE_8) throw new Error(`Unsupported palette mode ${format.info.paletteMode}.`);

  const labels = classifyCells(size, cell, dx, dy);
  const bits: number[] = [];
  for (const label of labels) bits.push((label >> 2) & 1, (label >> 1) & 1, label & 1);

  const capacity = capacityBytes(size);
  const bytes = new Uint8Array(capacity);
  for (let i = 0; i < capacity * 8; i++) if (bits[i]) bytes[i >> 3] |= 0x80 >> (i & 7);

  const ecc = readEccBytes(bytes, capacity);
  if (ecc.version !== RQR_VERSION) throw new RqrEccError(`Unsupported RQR version ${ecc.version}.`, true);
  const { text, mode } = decodePayload(ecc.data);
  return {
    text,
    version: RQR_VERSION,
    gridSize: size,
    encoding: mode,
    cellsUsed: Math.ceil((ecc.data.length * 8) / BITS_PER_CELL),
    cellsAvailable: layout.dataCells.length,
    recoverable: ecc.recoverable,
    corrected: ecc.corrected,
  };
}

export class SizeMismatch extends Error {
  size: number;
  constructor(size: number) {
    super(`Format information says ${size}×${size}.`);
    this.size = size;
  }
}

/** Decodes a grid of cell colours (e.g. straight from the encoder). */
export function decodeFromGrid(grid: string[][]): RqrDecodeResult {
  const size = grid.length;
  if (!grid.every((row) => row.length === size)) throw new Error('RQR grid must be square.');
  sizeIndexOf(size);
  const cell: CellReader = (row, col) => {
    const { r, g, b } = hexToRgb(grid[row][col]);
    return [r, g, b];
  };
  return readSymbol(size, cell);
}

// ---------- reading from a photo ----------

/** Per-channel median of a 3×3 sample grid spanning the middle 40% of a cell. */
export function cellSampler(image: PixelBuffer, map: Transform): CellReader {
  const { width, height, data } = image;
  const r = new Float64Array(9);
  const g = new Float64Array(9);
  const b = new Float64Array(9);
  return (row, col, dx = 0, dy = 0) => {
    let n = 0;
    for (let sy = -1; sy <= 1; sy++) {
      for (let sx = -1; sx <= 1; sx++) {
        const p = map(col + 0.5 + dx + sx * 0.2, row + 0.5 + dy + sy * 0.2);
        const x = Math.min(width - 1, Math.max(0, Math.round(p.x)));
        const y = Math.min(height - 1, Math.max(0, Math.round(p.y)));
        const o = (y * width + x) * 4;
        r[n] = data[o];
        g[n] = data[o + 1];
        b[n] = data[o + 2];
        n++;
      }
    }
    return [r.sort()[4], g.sort()[4], b.sort()[4]];
  };
}

/** Module-space centre of each finder pattern. */
function finderCentres(size: number): Point[] {
  return [
    { x: 3.5, y: 3.5 },
    { x: size - 3.5, y: 3.5 },
    { x: 3.5, y: size - 3.5 },
  ];
}

/**
 * Geometry for one size guess. Starts from the three finders (an affine map), then finds
 * alignment patterns outward from the top-left corner, refitting a least-squares
 * perspective map over every point found so far, so each prediction is accurate enough
 * for a small search window. Whatever the perspective map cannot explain (lens
 * distortion, curved paper) is measured at each alignment pattern and interpolated.
 */
export function buildTransform(
  binary: ReturnType<typeof binarize>,
  triple: FinderTriple,
  size: number,
  useFinderEdges = true
): Transform | null {
  const from = finderCentres(size);
  const to: Point[] = [triple.tl, triple.tr, triple.bl];
  let map = affine(from, to);
  if (!map) return null;

  // Each finder's outer edges lie 3.5 cells from its centre along the symbol's axes. With
  // the centres that is up to 15 points spread over three corners: enough for a proper
  // perspective fit before any alignment pattern is found (and for 21×21, which has none).
  const unit = (a: Point, b: Point) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  };
  const across = unit(triple.tl, triple.tr);
  const down = unit(triple.tl, triple.bl);
  const finders = [triple.tl, triple.tr, triple.bl];
  let interior = false;
  if (useFinderEdges) finders.forEach((finder, n) => {
    const centre = from[n];
    for (const [direction, offset] of [
      [across, { x: 3.5, y: 0 }],
      [{ x: -across.x, y: -across.y }, { x: -3.5, y: 0 }],
      [down, { x: 0, y: 3.5 }],
      [{ x: -down.x, y: -down.y }, { x: 0, y: -3.5 }],
    ] as Array<[Point, Point]>) {
      const edge = finderEdge(binary, finder, direction, finder.module);
      if (!edge) continue;
      from.push({ x: centre.x + offset.x, y: centre.y + offset.y });
      to.push(edge);
    }
  });
  if (useFinderEdges && from.length >= 9) {
    const fitted = fitHomography(from, to);
    if (fitted) {
      map = fitted;
      interior = true;
    }
  }
  const layout = layoutFor(size);
  if (!layout.alignments.length) return map;

  const legs = Math.hypot(triple.tr.x - triple.tl.x, triple.tr.y - triple.tl.y);
  const ordered = [...layout.alignments].sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
  const found: Array<{ module: Point; image: Point }> = [];
  for (const [row, col] of ordered) {
    const module = { x: col + 0.5, y: row + 0.5 };
    const predicted = map(module.x, module.y);
    const right = map(module.x + 1, module.y);
    const down = map(module.x, module.y + 1);
    const ex = { x: right.x - predicted.x, y: right.y - predicted.y };
    const ey = { x: down.x - predicted.x, y: down.y - predicted.y };
    const cell = Math.hypot(ex.x, ex.y);
    // Until an interior point fixes perspective, the affine guess can be well off.
    const radius = interior ? 2.5 * cell : Math.max(3 * cell, legs * 0.1);
    const hit = findAlignment(binary, predicted, ex, ey, radius);
    if (!hit) continue;
    from.push(module);
    to.push(hit);
    found.push({ module, image: hit });
    // Perspective needs a point off the lines through the finders: fitted to points along
    // the top/left edges only, it is degenerate and swings wildly. Until then refit affine.
    if (row > INTERIOR_FROM && col > INTERIOR_FROM) interior = true;
    map = (interior ? fitHomography(from, to) : fitAffine(from, to)) ?? map;
  }
  if (found.length < 3) return map;

  // Residual displacement at each lattice point, interpolated bilinearly between them.
  const global = map;
  const lattice = layout.alignmentLattice;
  const last = lattice.length - 1;
  const shifts: Array<Array<Point | null>> = lattice.map(() => lattice.map(() => null));
  for (const { module, image } of found) {
    const at = global(module.x, module.y);
    shifts[lattice.indexOf(module.y - 0.5)][lattice.indexOf(module.x - 0.5)] = { x: image.x - at.x, y: image.y - at.y };
  }
  const corners: Array<[number, number, Point]> = [
    [0, 0, triple.tl],
    [0, last, triple.tr],
    [last, 0, triple.bl],
  ];
  corners.forEach(([i, j, centre], n) => {
    const at = global(from[n].x, from[n].y);
    shifts[i][j] = { x: centre.x - at.x, y: centre.y - at.y };
  });
  // Lattice points with no pattern found borrow the average of their known neighbours.
  for (let pass = 0; pass < lattice.length; pass++) {
    for (let i = 0; i <= last; i++) {
      for (let j = 0; j <= last; j++) {
        if (shifts[i][j]) continue;
        const near = [shifts[i - 1]?.[j], shifts[i + 1]?.[j], shifts[i]?.[j - 1], shifts[i]?.[j + 1]].filter((p): p is Point => !!p);
        if (near.length) shifts[i][j] = { x: near.reduce((s, p) => s + p.x, 0) / near.length, y: near.reduce((s, p) => s + p.y, 0) / near.length };
      }
    }
  }
  const field = shifts.map((row) => row.map((p) => p ?? { x: 0, y: 0 }));
  const segment = (value: number) => {
    let i = 0;
    while (i < last - 1 && value > lattice[i + 1] + 0.5) i++;
    const t = (value - (lattice[i] + 0.5)) / (lattice[i + 1] - lattice[i]);
    return { i, t: Math.max(0, Math.min(1, t)) };
  };
  return (x, y) => {
    const p = global(x, y);
    const { i, t: ty } = segment(y);
    const { i: j, t: tx } = segment(x);
    const [s00, s01, s10, s11] = [field[i][j], field[i][j + 1], field[i + 1][j], field[i + 1][j + 1]];
    return {
      x: p.x + (1 - ty) * ((1 - tx) * s00.x + tx * s01.x) + ty * ((1 - tx) * s10.x + tx * s11.x),
      y: p.y + (1 - ty) * ((1 - tx) * s00.y + tx * s01.y) + ty * ((1 - tx) * s10.y + tx * s11.y),
    };
  };
}

export function estimateSize(triple: FinderTriple): number {
  // Under perspective the module size changes across the code, so each side uses the
  // average of the two finders at its ends rather than one global module size.
  const across = Math.hypot(triple.tr.x - triple.tl.x, triple.tr.y - triple.tl.y) / ((triple.tl.module + triple.tr.module) / 2) + 7;
  const down = Math.hypot(triple.bl.x - triple.tl.x, triple.bl.y - triple.tl.y) / ((triple.tl.module + triple.bl.module) / 2) + 7;
  return (across + down) / 2;
}

/** Size guesses nearest the estimate first. */
export function sizeGuesses(estimate: number): number[] {
  return [...SIZES].sort((a, b) => Math.abs(a - estimate) - Math.abs(b - estimate)).slice(0, 4);
}

export const SAMPLE_SHIFTS: Array<[number, number]> = [
  [0, 0],
  [0.12, 0],
  [-0.12, 0],
  [0, 0.12],
  [0, -0.12],
];

export type FrameInspection = {
  finders: number;
  triples: number;
  estimatedSize: number | null;
};

export function inspectFrame(image: PixelBuffer): FrameInspection {
  const candidates = findFinderCandidates(binarize(image));
  const triples = selectFinderTriples(candidates);
  return {
    finders: candidates.length,
    triples: triples.length,
    estimatedSize: triples.length ? Math.round(estimateSize(triples[0])) : null,
  };
}

/** Reads a symbol of a known size through a cell reader; throws if it can't. */
export type SymbolReader<T> = (size: number, cell: CellReader, dx: number, dy: number) => T;

export function decodeFromImageData(image: PixelBuffer): RqrDecodeResult {
  return decodeImageWith(image, readSymbol);
}

/**
 * Finds a symbol in a photo and reads it with `reader`. Detection, geometry and sampling
 * are format-independent; experimental formats plug in their own reader.
 */
export function decodeImageWith<T>(image: PixelBuffer, reader: SymbolReader<T>): T {
  if (image.width < MIN_SIZE || image.height < MIN_SIZE) {
    throw new Error('Image is too small to contain an RQR code.');
  }
  // Two binarisations: a small local window (robust to backgrounds and glare), then a wide
  // one (robust to heavy sensor noise and very large finders). If the first yields only
  // look-alike finders that do not decode, the second gets its turn.
  let lastError: Error | null = null;
  let finderCount = 0;
  for (const options of BINARIZATIONS) {
    const binary = binarize(image, options);
    const candidates = findFinderCandidates(binary);
    finderCount = Math.max(finderCount, candidates.length);
    for (const triple of selectFinderTriples(candidates)) {
      const result = decodeTriple(image, binary, triple, reader);
      if (!(result instanceof Error)) return result;
      lastError = result;
    }
  }
  if (lastError) throw lastError;
  throw new Error(finderCount ? `Found ${finderCount} finder pattern(s), need 3.` : 'No RQR finder patterns found.');
}

export const BINARIZATIONS: Array<{ threshold?: number; window?: number }> = [{}, { threshold: 1, window: 1 / 8 }];

/** Tries every plausible size and sampling offset for one finder triple. */
function decodeTriple<T>(
  image: PixelBuffer,
  binary: ReturnType<typeof binarize>,
  triple: FinderTriple,
  reader: SymbolReader<T>
): T | Error {
  let lastError: Error = new Error('Could not decode RQR code.');
  const tried = new Set<number>();
  const queue = sizeGuesses(estimateSize(triple));
  while (queue.length) {
    const size = queue.shift() as number;
    if (tried.has(size)) continue;
    tried.add(size);
    // Finder-edge perspective first; plain three-finder geometry as a fallback in case
    // an edge was mismeasured (noise, damage) and skewed the fit.
    let jumped = false;
    for (const useEdges of [true, false]) {
      const map = buildTransform(binary, triple, size, useEdges);
      if (!map) continue;
      const cell = cellSampler(image, map);
      for (const [dx, dy] of SAMPLE_SHIFTS) {
        try {
          return reader(size, cell, dx, dy);
        } catch (error) {
          if (error instanceof SizeMismatch) {
            // The format strip is readable and names a different size: go straight there.
            queue.unshift(error.size);
            jumped = true;
            break;
          }
          lastError = error instanceof Error ? error : new Error(String(error));
          // Unreadable format means the geometry is off; shifting the samples won't help.
          if (lastError.message.startsWith('Could not read the RQR format')) break;
        }
      }
      if (jumped) break;
    }
  }
  return lastError;
}

export function tryDecodeFromImageData(image: PixelBuffer): RqrDecodeResult | null {
  try {
    return decodeFromImageData(image);
  } catch {
    return null;
  }
}

function loadImage(source: Blob | string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not load RQR image.'));
    image.src = typeof source === 'string' ? source : URL.createObjectURL(source);
  });
}

export async function decodeFromImageSource(source: Blob | string | HTMLImageElement): Promise<RqrDecodeResult> {
  const image = source instanceof HTMLImageElement ? source : await loadImage(source);
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context not supported');
  ctx.drawImage(image, 0, 0);
  return decodeFromImageData(ctx.getImageData(0, 0, image.width, image.height));
}

