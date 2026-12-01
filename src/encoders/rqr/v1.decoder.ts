import { colorDecoder } from '../color.encoders';
import { decompactCodes, huffmanDecode } from '../huffman.encoders';
import { binaryToAscii, bitsToBytes, bitsToUint, bytesToBits, hexToRgb, padBits, rgbDistance, rgbToHex } from '../utils';
import { META_BLOCK_BYTES, META_PARITY_BYTES, RqrEccError, readEccBytes } from './ecc';
import { ReedSolomonError, rsDecode } from './reedsolomon';
import { capacityBytes, encode, encodeLegacyV1 } from './v1.encoder';
import { unwarpRqr, unwarpRqrCandidates } from './perspective';
import {
  calculateMarkers,
  countDataCells,
  getCalibrationMarkerColor,
  isDataCell,
  v1Info,
} from './geometry';
import {
  GRID_SIZE_BITS,
  HEADER_LENGTH_BITS,
  PAYLOAD_LENGTH_BITS,
  V1_VERSION,
  V2_VERSION,
  VERSION_BITS,
} from './v1.format';

export type PixelBuffer = {
  width: number;
  height: number;
  data: ArrayLike<number>;
};

export type RqrDecodeResult = {
  text: string;
  version: number;
  gridSize: number;
  cellsUsed: number;
  cellsAvailable: number;
  backupLevel: number;
  detectScore?: number;
  agreement?: number;
  /** v2 only: bytes repaired by Reed-Solomon while decoding. */
  corrected?: number;
  /** v2 only: fraction of bytes that could be corrupted and still decode. */
  recoverable?: number;
};

type ParsedPrimary = {
  version: number;
  gridSize: number;
  header: string;
  payload: string;
  primaryLen: number;
};

const BIT_SIZE = v1Info.bitSize;
const MAX_HEADER_BYTES = 2048;
const MIN_CELL_AGREEMENT = 0.78;
// v2 codes are already validated by Reed-Solomon, so damaged cells only need a sanity floor.
const MIN_CELL_AGREEMENT_ECC = 0.5;
const MAX_DETECT_SCORE = 95;
const SAMPLE_SHIFTS: Array<[number, number]> = [
  [0, 0],
  [0.16, 0],
  [-0.16, 0],
  [0, 0.16],
  [0, -0.16],
];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getPixel(image: PixelBuffer, x: number, y: number): { r: number; g: number; b: number } {
  const px = clamp(Math.round(x), 0, image.width - 1);
  const py = clamp(Math.round(y), 0, image.height - 1);
  const index = (py * image.width + px) * 4;
  return { r: image.data[index], g: image.data[index + 1], b: image.data[index + 2] };
}

type RGB = { r: number; g: number; b: number };

function redness(p: RGB): number {
  return p.r - (p.g + p.b) / 2;
}

function greenness(p: RGB): number {
  return p.g - (p.r + p.b) / 2;
}

function blueness(p: RGB): number {
  return p.b - (p.r + p.g) / 2;
}

function luma(p: RGB): number {
  return (p.r + p.g + p.b) / 3;
}

function chroma(p: RGB): number {
  return Math.max(p.r, p.g, p.b) - Math.min(p.r, p.g, p.b);
}

/** Reused between calls: sampleCell runs for every cell of every decode attempt. */
let sampleScratch = new Float64Array(0);

function sampleCell(
  image: PixelBuffer,
  row: number,
  col: number,
  cellWidth: number,
  cellHeight: number,
  shiftX = 0,
  shiftY = 0
): RGB {
  const cx = (col + 0.5 + shiftX) * cellWidth;
  const cy = (row + 0.5 + shiftY) * cellHeight;
  const radius = Math.max(1, Math.floor(Math.min(cellWidth, cellHeight) * 0.22));
  // Per-channel median of the patch: a seam, edge blend or speck of glare inside the patch
  // cannot drag the cell's colour the way it drags a mean (on a code with anti-aliased
  // seams this cut the bytes needing repair from ~90 to 0). Reads channels directly (no
  // object per pixel) since this is the decoder's hottest loop.
  const source = image.data;
  const maxX = image.width - 1;
  const maxY = image.height - 1;
  const side = 2 * radius + 1;
  if (sampleScratch.length < side * side * 3) sampleScratch = new Float64Array(side * side * 3);
  const reds = sampleScratch.subarray(0, side * side);
  const greens = sampleScratch.subarray(side * side, 2 * side * side);
  const blues = sampleScratch.subarray(2 * side * side, 3 * side * side);
  let count = 0;
  for (let dy = -radius; dy <= radius; dy++) {
    const row = clamp(Math.round(cy + dy), 0, maxY) * image.width;
    for (let dx = -radius; dx <= radius; dx++) {
      const index = (row + clamp(Math.round(cx + dx), 0, maxX)) * 4;
      reds[count] = source[index];
      greens[count] = source[index + 1];
      blues[count] = source[index + 2];
      count++;
    }
  }
  const mid = count >> 1;
  return { r: reds.sort()[mid], g: greens.sort()[mid], b: blues.sort()[mid] };
}

function finderSignatureOk(image: PixelBuffer, gridSize: number): boolean {
  const cellWidth = image.width / gridSize;
  const cellHeight = image.height / gridSize;
  const last = gridSize - 1;
  const tl = sampleCell(image, 0, 0, cellWidth, cellHeight);
  const tr = sampleCell(image, 0, last, cellWidth, cellHeight);
  const bl = sampleCell(image, last, 0, cellWidth, cellHeight);
  const br = sampleCell(image, last, last, cellWidth, cellHeight);

  return (
    redness(tl) > 24 &&
    blueness(tr) > 24 &&
    greenness(bl) > 24 &&
    luma(br) < 90 &&
    chroma(tl) > 40 &&
    chroma(tr) > 40 &&
    chroma(bl) > 40 &&
    redness(tl) > redness(tr) &&
    redness(tl) > redness(bl) &&
    blueness(tr) > blueness(tl) &&
    greenness(bl) > greenness(tl)
  );
}

function scoreGridSize(image: PixelBuffer, gridSize: number): number {
  const cellWidth = image.width / gridSize;
  const cellHeight = image.height / gridSize;
  const markers = calculateMarkers(gridSize);
  let total = 0;
  let count = 0;

  for (const marker of markers) {
    for (const [row, col] of marker.coords) {
      const expected = hexToRgb(marker.color(row, col));
      const actual = sampleCell(image, row, col, cellWidth, cellHeight);
      total += rgbDistance(expected, actual);
      count++;
    }
  }

  return count === 0 ? Infinity : total / count;
}

export function detectGridSize(image: PixelBuffer): { gridSize: number; score: number } {
  const ranked = v1Info.gridSize
    .map((gridSize) => ({
      gridSize,
      score: scoreGridSize(image, gridSize),
      signature: finderSignatureOk(image, gridSize),
    }))
    .sort((a, b) => a.score - b.score);

  const signed = ranked.filter((item) => item.signature);
  const best = signed[0] ?? ranked[0];
  const second = signed[1];

  if (!signed.length || best.score > MAX_DETECT_SCORE) {
    throw new Error(
      `Could not detect an RQR code (best ${ranked[0].gridSize}×${ranked[0].gridSize}, score ${ranked[0].score.toFixed(0)}).`
    );
  }

  if (second) {
    const gap = second.score - best.score;
    const clearWinner = best.score <= 40 || gap >= Math.max(8, best.score * 0.12);
    if (!clearWinner) {
      throw new Error(
        `Ambiguous RQR grid (best ${best.gridSize}×${best.gridSize} score ${best.score.toFixed(0)}, next ${second.gridSize}×${second.gridSize} score ${second.score.toFixed(0)}).`
      );
    }
  }

  return { gridSize: best.gridSize, score: best.score };
}

export type RqrFrameInspect = {
  width: number;
  height: number;
  content: RqrContentBounds | null;
  imageCorners: {
    tl: { r: number; g: number; b: number };
    tr: { r: number; g: number; b: number };
    bl: { r: number; g: number; b: number };
    br: { r: number; g: number; b: number };
  };
  sizes: Array<{ gridSize: number; score: number; signature: boolean }>;
};

function ensureSquare(image: PixelBuffer): PixelBuffer {
  if (image.width === image.height) return image;
  return cropSquare(image, 0);
}

export function inspectRqrFrame(image: PixelBuffer): RqrFrameInspect {
  const warped = unwarpRqr(image);
  const content = findContentBounds(image);
  const frame = warped ?? (content
    ? cropRect(image, content.x, content.y, content.size, content.size)
    : ensureSquare(image));
  const margin = Math.max(2, Math.round(Math.min(frame.width, frame.height) * 0.03));
  return {
    width: frame.width,
    height: frame.height,
    content,
    imageCorners: {
      tl: getPixel(frame, margin, margin),
      tr: getPixel(frame, frame.width - 1 - margin, margin),
      bl: getPixel(frame, margin, frame.height - 1 - margin),
      br: getPixel(frame, frame.width - 1 - margin, frame.height - 1 - margin),
    },
    sizes: v1Info.gridSize.map((gridSize) => ({
      gridSize,
      score: scoreGridSize(frame, gridSize),
      signature: finderSignatureOk(frame, gridSize),
    })),
  };
}

const PALETTE_LEVELS = [0, 85, 170, 255];
/** Side of a colour-calibration tile, in cells. */
const LEVEL_TILE_CELLS = 14;
/** A tile needs this many data cells for its own level fit (4 levels per channel). */
const MIN_TILE_CELLS = 60;

/**
 * Learns, per colour channel, where the camera put each of the 4 palette levels.
 *
 * Cameras apply tone curves, contrast and saturation boosts, so the mid levels (85, 170)
 * land far from a straight line between black and white. The data cells themselves are a
 * near-uniform mix of all four levels, so 1-D k-means over each channel (seeded from the
 * measured black marker and white border cells) finds the real level positions.
 */
function kMeans4(values: number[], start: number[]): { centres: number[]; spread: number } {
  let centres = start.slice();
  let spread = 0;
  for (let iteration = 0; iteration < 15; iteration++) {
    const sums = [0, 0, 0, 0];
    const counts = [0, 0, 0, 0];
    spread = 0;
    for (const value of values) {
      let best = 0;
      for (let k = 1; k < 4; k++) {
        if (Math.abs(value - centres[k]) < Math.abs(value - centres[best])) best = k;
      }
      sums[best] += value;
      counts[best]++;
      spread += (value - centres[best]) ** 2;
    }
    const next = centres.map((centre, k) => (counts[k] ? sums[k] / counts[k] : centre));
    const settled = next.every((centre, k) => Math.abs(centre - centres[k]) < 0.25);
    centres = next;
    if (settled) break;
  }
  return { centres, spread };
}

function orderedAndDistinct(centres: number[]): boolean {
  return centres.every((centre, k) => k === 0 || centre - centres[k - 1] >= 8);
}

function learnChannelLevels(values: number[], black: number, white: number): number[] {
  const linear = PALETTE_LEVELS.map((level) => black + ((white - black) * level) / 255);
  if (white - black < 30 || values.length < 16) return PALETTE_LEVELS;
  // Two starting points: the black-white line, and quartiles of the data (the four levels
  // are about equally common). The line can get stuck when exposure pushes a mid level
  // next to white; quartiles cannot. Keep whichever clusters more tightly.
  const sorted = [...values].sort((x, y) => x - y);
  const quartiles = [0.125, 0.375, 0.625, 0.875].map((q) => sorted[Math.floor(q * (sorted.length - 1))]);
  const fits = [kMeans4(values, linear), kMeans4(values, quartiles)].filter((fit) => orderedAndDistinct(fit.centres));
  if (!fits.length) return linear;
  return fits.reduce((best, fit) => (fit.spread < best.spread ? fit : best)).centres;
}

function nearestLevel(value: number, centres: number[]): number {
  let best = 0;
  for (let k = 1; k < 4; k++) {
    if (Math.abs(value - centres[k]) < Math.abs(value - centres[best])) best = k;
  }
  return PALETTE_LEVELS[best];
}

export function sampleImageToGrid(
  image: PixelBuffer,
  gridSize: number,
  shiftX = 0,
  shiftY = 0
): string[][] {
  const cellWidth = image.width / gridSize;
  const cellHeight = image.height / gridSize;
  const raw: RGB[][] = [];
  const dataColours: RGB[] = [];
  const whiteColours: RGB[] = [];
  const blackColours: RGB[] = [];
  const blackHex = rgbToHex(0, 0, 0);

  for (let row = 0; row < gridSize; row++) {
    raw[row] = [];
    for (let col = 0; col < gridSize; col++) {
      const colour = sampleCell(image, row, col, cellWidth, cellHeight, shiftX, shiftY);
      raw[row][col] = colour;
      const marker = getCalibrationMarkerColor(row, col, gridSize);
      if (marker === blackHex) blackColours.push(colour);
      else if (!marker && isDataCell(row, col, gridSize)) dataColours.push(colour);
      else if (!marker) whiteColours.push(colour);
    }
  }

  const median = (list: number[]) => [...list].sort((x, y) => x - y)[list.length >> 1] ?? 0;
  const channels = ['r', 'g', 'b'] as const;
  const globalLevels = channels.map((channel) =>
    learnChannelLevels(
      dataColours.map((colour) => colour[channel]),
      median(blackColours.map((colour) => colour[channel])),
      median(whiteColours.map((colour) => colour[channel]))
    )
  );

  // Glare or uneven light shifts the levels in one part of the code only, so refine the
  // levels per tile (starting from the global fit) wherever a tile has enough data cells.
  const tiles = Math.max(1, Math.round(gridSize / LEVEL_TILE_CELLS));
  const tileOf = (index: number) => Math.min(tiles - 1, Math.floor((index * tiles) / gridSize));
  const tileLevels: number[][][] = [];
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const members: RGB[] = [];
      for (let row = 0; row < gridSize; row++) {
        if (tileOf(row) !== ty) continue;
        for (let col = 0; col < gridSize; col++) {
          if (tileOf(col) === tx && isDataCell(row, col, gridSize)) members.push(raw[row][col]);
        }
      }
      tileLevels[ty * tiles + tx] = channels.map((channel, c) => {
        if (tiles === 1 || members.length < MIN_TILE_CELLS) return globalLevels[c];
        const fit = kMeans4(members.map((colour) => colour[channel]), globalLevels[c]);
        return orderedAndDistinct(fit.centres) ? fit.centres : globalLevels[c];
      });
    }
  }

  const grid: string[][] = [];
  for (let row = 0; row < gridSize; row++) {
    grid[row] = [];
    for (let col = 0; col < gridSize; col++) {
      const marker = getCalibrationMarkerColor(row, col, gridSize);
      if (marker) {
        grid[row][col] = marker;
        continue;
      }
      const levels = tileLevels[tileOf(row) * tiles + tileOf(col)];
      const { r, g, b } = raw[row][col];
      grid[row][col] = rgbToHex(nearestLevel(r, levels[0]), nearestLevel(g, levels[1]), nearestLevel(b, levels[2]));
    }
  }

  return grid;
}

function cropRect(image: PixelBuffer, x0: number, y0: number, width: number, height: number): PixelBuffer {
  // Copies raw channel values without a per-pixel object: this runs on every scan inset of
  // every camera frame, and the object-per-pixel version could stay unoptimised in V8.
  const data = new Uint8ClampedArray(width * height * 4);
  const source = image.data;
  const maxX = image.width - 1;
  const maxY = image.height - 1;
  for (let y = 0; y < height; y++) {
    const sourceRow = clamp(Math.round(y0 + y), 0, maxY) * image.width;
    for (let x = 0; x < width; x++) {
      const from = (sourceRow + clamp(Math.round(x0 + x), 0, maxX)) * 4;
      const to = (y * width + x) * 4;
      data[to] = source[from];
      data[to + 1] = source[from + 1];
      data[to + 2] = source[from + 2];
      data[to + 3] = 255;
    }
  }
  return { width, height, data };
}

function cropSquare(image: PixelBuffer, inset: number): PixelBuffer {
  const minSide = Math.min(image.width, image.height);
  const size = Math.max(32, Math.round(minSide * (1 - 2 * inset)));
  const x0 = Math.round((image.width - size) / 2);
  const y0 = Math.round((image.height - size) / 2);
  return cropRect(image, x0, y0, size, size);
}

function isRedFinder(p: RGB): boolean {
  return p.r > 90 && redness(p) > 22 && p.r > p.g + 18 && p.r > p.b + 18;
}

function isBlueFinder(p: RGB): boolean {
  return p.b > 90 && blueness(p) > 22 && p.b > p.r + 18 && p.b > p.g + 18;
}

function isGreenFinder(p: RGB): boolean {
  return p.g > 90 && greenness(p) > 22 && p.g > p.r + 18 && p.g > p.b + 18;
}

type Point = { x: number; y: number };

export type RqrContentBounds = { x: number; y: number; size: number };

function toSquareBounds(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  image: PixelBuffer,
  pad = 0
): RqrContentBounds | null {
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(image.width - 1, maxX + pad);
  maxY = Math.min(image.height - 1, maxY + pad);

  const width = maxX - minX + 1;
  const height = maxY - minY + 1;
  if (width < 21 || height < 21) return null;
  if (width >= image.width * 0.98 && height >= image.height * 0.98) return null;

  const size = Math.max(width, height);
  let x = minX - Math.floor((size - width) / 2);
  let y = minY - Math.floor((size - height) / 2);
  x = clamp(x, 0, Math.max(0, image.width - size));
  y = clamp(y, 0, Math.max(0, image.height - size));
  const square = Math.min(size, image.width - x, image.height - y);
  if (square < 21) return null;
  return { x, y, size: square };
}

function locateFinderSquare(image: PixelBuffer): RqrContentBounds | null {
  const stride = Math.max(1, Math.floor(Math.min(image.width, image.height) / 220));
  let tl: Point | null = null;
  let tr: Point | null = null;
  let bl: Point | null = null;
  let reds = 0;
  let blues = 0;
  let greens = 0;

  for (let y = 0; y < image.height; y += stride) {
    for (let x = 0; x < image.width; x += stride) {
      const pixel = getPixel(image, x, y);
      if (isRedFinder(pixel)) {
        reds++;
        if (!tl || x + y < tl.x + tl.y) tl = { x, y };
      }
      if (isBlueFinder(pixel)) {
        blues++;
        if (!tr || x - y > tr.x - tr.y) tr = { x, y };
      }
      if (isGreenFinder(pixel)) {
        greens++;
        if (!bl || y - x > bl.y - bl.x) bl = { x, y };
      }
    }
  }

  if (!tl || !tr || !bl || reds < 6 || blues < 6 || greens < 6) return null;

  const width = tr.x - Math.min(tl.x, bl.x);
  const height = bl.y - Math.min(tl.y, tr.y);
  if (width < 21 || height < 21) return null;
  if (Math.max(width, height) / Math.min(width, height) > 1.4) return null;
  if (tr.x <= tl.x + 16 || bl.y <= tl.y + 16) return null;
  if (Math.abs(tr.y - tl.y) > height * 0.28) return null;
  if (Math.abs(bl.x - tl.x) > width * 0.28) return null;

  return toSquareBounds(
    Math.min(tl.x, bl.x),
    Math.min(tl.y, tr.y),
    Math.max(tr.x, tl.x + height),
    Math.max(bl.y, tl.y + width),
    image,
    stride
  );
}

export function findContentBounds(image: PixelBuffer): RqrContentBounds | null {
  return locateFinderSquare(image);
}

function contentFrame(image: PixelBuffer): PixelBuffer | null {
  const bounds = findContentBounds(image);
  if (!bounds) return null;
  return cropRect(image, bounds.x, bounds.y, bounds.size, bounds.size);
}

/** Grid sizes whose marker pattern fits this frame, best first. */
function plausibleGridSizes(image: PixelBuffer): Array<{ gridSize: number; score: number }> {
  return v1Info.gridSize
    .map((gridSize) => ({ gridSize, score: scoreGridSize(image, gridSize), signature: finderSignatureOk(image, gridSize) }))
    .filter((size) => size.signature && size.score <= MAX_DETECT_SCORE)
    .sort((a, b) => a.score - b.score);
}

type CellLists = { data: Array<[number, number]>; white: Array<[number, number]>; black: Array<[number, number]> };
const cellListCache = new Map<number, CellLists>();

/** Data cells in encoding order, plus the known-white and known-black cells, per grid size. */
function cellLists(gridSize: number): CellLists {
  let lists = cellListCache.get(gridSize);
  if (!lists) {
    lists = { data: [], white: [], black: [] };
    const blackHex = rgbToHex(0, 0, 0);
    for (let row = 0; row < gridSize; row++) {
      for (let col = 0; col < gridSize; col++) {
        const marker = getCalibrationMarkerColor(row, col, gridSize);
        if (marker === blackHex) lists.black.push([row, col]);
        else if (!marker && isDataCell(row, col, gridSize)) lists.data.push([row, col]);
        else if (!marker) lists.white.push([row, col]);
      }
    }
    cellListCache.set(gridSize, lists);
  }
  return lists;
}

/** Cells sampled to calibrate colour levels in the quick header check. */
const QUICK_LEVEL_SAMPLES = 240;

/**
 * Cheap pre-check before a full decode: does this grid size (and sampling offset) yield a
 * valid v2 meta block? The meta block (version + data length, Reed-Solomon protected) sits
 * in the first and last ~16 data cells, so this samples only those plus a few hundred
 * cells for colour levels, instead of every cell. Wrong sizes are rejected in about a
 * millisecond rather than after a full 15-45ms sampling pass.
 */
function metaBlockLooksValid(image: PixelBuffer, gridSize: number, shiftX: number, shiftY: number): boolean {
  const cellWidth = image.width / gridSize;
  const cellHeight = image.height / gridSize;
  const { data, white, black } = cellLists(gridSize);
  const at = ([row, col]: [number, number]) => sampleCell(image, row, col, cellWidth, cellHeight, shiftX, shiftY);

  const stride = Math.max(1, Math.floor(data.length / QUICK_LEVEL_SAMPLES));
  const sample = data.filter((_, i) => i % stride === 0).map(at);
  const whites = white.map(at);
  const blacks = black.map(at);
  const median = (list: number[]) => [...list].sort((x, y) => x - y)[list.length >> 1] ?? 0;
  const levels = (['r', 'g', 'b'] as const).map((channel) =>
    learnChannelLevels(
      sample.map((colour) => colour[channel]),
      median(blacks.map((colour) => colour[channel])),
      median(whites.map((colour) => colour[channel]))
    )
  );
  const bitsOf = (colour: RGB) =>
    [colour.r, colour.g, colour.b]
      .map((value, c) => (PALETTE_LEVELS.indexOf(nearestLevel(value, levels[c])) >>> 0).toString(2).padStart(2, '0'))
      .join('');

  const capacity = capacityBytes(gridSize);
  const metaAt = (startByte: number): boolean => {
    const firstBit = startByte * 8;
    const firstCell = Math.floor(firstBit / BIT_SIZE);
    const lastCell = Math.ceil((firstBit + META_BLOCK_BYTES * 8) / BIT_SIZE);
    if (lastCell > data.length) return false;
    const bits = data.slice(firstCell, lastCell).map(at).map(bitsOf).join('');
    const offset = firstBit - firstCell * BIT_SIZE;
    const bytes = bitsToBytes(bits.slice(offset, offset + META_BLOCK_BYTES * 8));
    try {
      const meta = rsDecode(bytes, META_PARITY_BYTES).data;
      return meta[0] === V2_VERSION && meta[1] === 0;
    } catch (error) {
      if (error instanceof ReedSolomonError) return false;
      throw error;
    }
  };
  return metaAt(0) || metaAt(capacity - META_BLOCK_BYTES);
}

function tryFullDecode(image: PixelBuffer, gridSize: number, shiftX: number, shiftY: number, score: number) {
  return { ...decodeFromGrid(sampleImageToGrid(image, gridSize, shiftX, shiftY)), detectScore: score };
}

function decodeExactFrame(image: PixelBuffer): RqrDecodeResult {
  // The marker score only looks at the corner cells, which sit in nearly the same place for
  // every grid size, so under blur, tilt or odd lighting it often ranks the wrong size
  // first (33 came 5th in one tilted photo). So every plausible size is considered, but
  // each is screened by the cheap meta-block check before a full decode. Shifts go in the
  // outer loop so every size gets its centred attempt before any shifted ones.
  const sizes = plausibleGridSizes(image);
  if (!sizes.length) detectGridSize(image); // throws the descriptive "could not detect" error
  let lastError: Error | null = null;

  for (const [shiftX, shiftY] of SAMPLE_SHIFTS) {
    for (const size of sizes) {
      if (!metaBlockLooksValid(image, size.gridSize, shiftX, shiftY)) continue;
      try {
        const decoded = tryFullDecode(image, size.gridSize, shiftX, shiftY, size.score);
        if (decoded.version === V2_VERSION) return decoded;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
      }
    }
  }

  // v1 codes (made before error correction) have no meta block, so the screen above never
  // passes them. Fall back to full decodes at the best-ranked size, as before.
  let best: RqrDecodeResult | null = null;
  const top = sizes[0];
  for (const [shiftX, shiftY] of SAMPLE_SHIFTS) {
    try {
      const decoded = tryFullDecode(image, top.gridSize, shiftX, shiftY, top.score);
      if (decoded.version === V2_VERSION) return decoded;
      if (!best || (decoded.agreement ?? 0) > (best.agreement ?? 0)) best = decoded;
    } catch (error) {
      lastError ??= error instanceof Error ? error : new Error(String(error));
    }
  }

  if (best) return best;
  throw lastError ?? new Error('Could not decode RQR payload.');
}

function readBits(bits: string, offset: number, width: number): string {
  if (offset + width > bits.length) {
    throw new Error('RQR bitstream is truncated.');
  }
  return bits.slice(offset, offset + width);
}

function parsePrimary(bits: string, expectedGridSize?: number, expectedVersion = V1_VERSION): ParsedPrimary {
  let offset = 0;
  const version = bitsToUint(readBits(bits, offset, VERSION_BITS));
  offset += VERSION_BITS;
  if (version !== expectedVersion) {
    throw new Error(`Unsupported RQR version ${version}.`);
  }

  const gridSize = bitsToUint(readBits(bits, offset, GRID_SIZE_BITS));
  offset += GRID_SIZE_BITS;
  if (!v1Info.gridSize.includes(gridSize)) {
    throw new Error(`Unsupported RQR grid size ${gridSize}.`);
  }
  if (expectedGridSize !== undefined && gridSize !== expectedGridSize) {
    throw new Error(`Grid size mismatch: bitstream has ${gridSize}, image has ${expectedGridSize}.`);
  }

  const headerLength = bitsToUint(readBits(bits, offset, HEADER_LENGTH_BITS));
  offset += HEADER_LENGTH_BITS;
  if (headerLength < 1 || headerLength > MAX_HEADER_BYTES) {
    throw new Error(`Invalid RQR header length ${headerLength}.`);
  }
  const headerBits = readBits(bits, offset, headerLength * 8);
  offset += headerLength * 8;

  const payloadLength = bitsToUint(readBits(bits, offset, PAYLOAD_LENGTH_BITS));
  offset += PAYLOAD_LENGTH_BITS;
  if (payloadLength < 1) {
    throw new Error('RQR payload is empty.');
  }
  const payload = readBits(bits, offset, payloadLength);
  offset += payloadLength;

  return {
    version,
    gridSize,
    header: binaryToAscii(headerBits),
    payload,
    primaryLen: padBits(bits.slice(0, offset), BIT_SIZE).length,
  };
}

function majorityVote(rawBits: string, primaryLen: number): string {
  if (primaryLen <= 0) {
    throw new Error('Invalid primary bitstream length.');
  }

  const voted: string[] = [];
  for (let i = 0; i < primaryLen; i++) {
    let zeros = 0;
    let ones = 0;
    let copy0: string | undefined;
    for (let start = 0; start < rawBits.length; start += primaryLen) {
      const bit = rawBits[start + i];
      if (bit === undefined) continue;
      if (start === 0) copy0 = bit;
      if (bit === '1') ones++;
      else zeros++;
    }
    if (ones === zeros) voted.push(copy0 ?? '0');
    else voted.push(ones > zeros ? '1' : '0');
  }
  return voted.join('');
}

function finishDecode(
  parsed: ParsedPrimary,
  cellsAvailable: number,
  ecc?: { corrected: number; recoverable: number }
): RqrDecodeResult {
  const codes = decompactCodes(parsed.header);
  if (!Object.keys(codes).length) {
    throw new Error('RQR Huffman table is empty.');
  }
  const text = huffmanDecode(parsed.payload, codes, { strict: true });
  if (!text) {
    throw new Error('Decoded RQR text is empty.');
  }
  const cellsUsed = parsed.primaryLen / BIT_SIZE;

  return {
    text,
    version: parsed.version,
    gridSize: parsed.gridSize,
    cellsUsed,
    cellsAvailable,
    backupLevel: cellsAvailable / cellsUsed,
    ...ecc,
  };
}

function decodeEccBits(rawBits: string, gridSize: number): RqrDecodeResult {
  const capacity = capacityBytes(gridSize);
  const ecc = readEccBytes(bitsToBytes(rawBits.slice(0, capacity * 8)), capacity);
  if (ecc.version !== V2_VERSION) {
    throw new RqrEccError(`Unsupported RQR version ${ecc.version}.`, true);
  }
  const parsed = parsePrimary(bytesToBits(ecc.data), gridSize, V2_VERSION);
  return finishDecode(parsed, countDataCells(gridSize), {
    corrected: ecc.corrected,
    recoverable: ecc.recoverable,
  });
}

function decodeRawBits(rawBits: string, gridSize: number): RqrDecodeResult {
  try {
    return decodeEccBits(rawBits, gridSize);
  } catch (error) {
    // Only fall back to v1 when no v2 meta block was found. Anything else means this is
    // a v2 code (the meta block decoded), and its error is the useful one to report.
    if (!(error instanceof RqrEccError) || error.metaFound) throw error;
  }
  return decodeLegacyBits(rawBits, gridSize);
}

function decodeLegacyBits(rawBits: string, gridSize: number): RqrDecodeResult {
  const cellsAvailable = countDataCells(gridSize);
  const errors: string[] = [];
  const tryFinish = (parsed: ParsedPrimary) => finishDecode(parsed, cellsAvailable);

  try {
    const parsed = parsePrimary(rawBits, gridSize);
    try {
      return tryFinish(parsePrimary(majorityVote(rawBits, parsed.primaryLen), gridSize));
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }

    for (let offset = 0; offset + parsed.primaryLen <= rawBits.length; offset += parsed.primaryLen) {
      try {
        return tryFinish(parsePrimary(rawBits.slice(offset, offset + parsed.primaryLen), gridSize));
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  throw new Error(errors[0] || 'Could not decode RQR payload.');
}

function dataCellAgreement(sampled: string[][], expected: string[][]): number {
  const gridSize = sampled.length;
  let same = 0;
  let total = 0;
  for (let row = 0; row < gridSize; row++) {
    for (let col = 0; col < gridSize; col++) {
      if (!isDataCell(row, col, gridSize)) continue;
      total++;
      if (colorDecoder([sampled[row][col]], BIT_SIZE) === colorDecoder([expected[row][col]], BIT_SIZE)) {
        same++;
      }
    }
  }
  return total === 0 ? 0 : same / total;
}

export function decodeFromGrid(grid: string[][]): RqrDecodeResult {
  if (!grid.length || grid.some((row) => row.length !== grid.length)) {
    throw new Error('RQR grid must be square.');
  }

  const gridSize = grid.length;
  if (!v1Info.gridSize.includes(gridSize)) {
    throw new Error(`Unsupported RQR grid size ${gridSize}.`);
  }

  const dataColors: string[] = [];
  for (let row = 0; row < gridSize; row++) {
    for (let col = 0; col < gridSize; col++) {
      if (isDataCell(row, col, gridSize)) {
        dataColors.push(grid[row][col]);
      }
    }
  }

  const result = decodeRawBits(colorDecoder(dataColors, BIT_SIZE), gridSize);
  const encoded = result.version === V2_VERSION ? encode(result.text) : encodeLegacyV1(result.text);
  if (encoded.gridSize !== gridSize) {
    throw new Error(
      `Decoded text does not match this RQR grid (${encoded.gridSize} vs ${gridSize}).`
    );
  }
  const agreement = dataCellAgreement(grid, encoded.grid);
  const minAgreement = result.version === V2_VERSION ? MIN_CELL_AGREEMENT_ECC : MIN_CELL_AGREEMENT;
  if (agreement < minAgreement) {
    throw new Error(`RQR cell agreement too low (${Math.round(agreement * 100)}%).`);
  }
  return { ...result, agreement };
}

/** Share of pixels, by brightness, averaged for the white and black reference points. */
const WHITE_PATCH_SHARE = 0.03;
const BLACK_PATCH_SHARE = 0.01;

/**
 * White balance + contrast stretch ("white patch" method). Dim photos and photos under
 * coloured light (warm bulbs, shade, screen tint) shift every channel differently, which
 * breaks both the marker colour checks and the 4-level channel quantisation.
 *
 * The white point is the average colour of the brightest pixels *by luma*: the paper and
 * white cells. Per-channel percentiles would be fooled by saturated data cells (a pure
 * blue cell is the "brightest blue" even under warm light). The black point likewise
 * comes from the darkest pixels. Each channel is then stretched so white maps to 255 and
 * black to 0. Returns null when the image is already well balanced.
 */
export function autoLevels(image: PixelBuffer): PixelBuffer | null {
  const pixelCount = image.width * image.height;
  const step = Math.max(1, Math.floor(pixelCount / 40000));
  const byLuma: Array<Array<[number, number, number]>> = Array.from({ length: 256 }, () => []);
  let samples = 0;
  for (let i = 0; i < pixelCount; i += step) {
    const o = i * 4;
    const r = image.data[o];
    const g = image.data[o + 1];
    const b = image.data[o + 2];
    byLuma[Math.round(0.299 * r + 0.587 * g + 0.114 * b)].push([r, g, b]);
    samples++;
  }

  // Brightest (or darkest) pixels by luma, then only those near their median colour: bright
  // saturated cells (yellow, cyan) can be almost as bright as white paper and would skew it.
  const patch = (share: number, fromTop: boolean): number[] => {
    const wanted = Math.max(1, Math.round(samples * share));
    const picked: Array<[number, number, number]> = [];
    for (let k = 0; k < 256 && picked.length < wanted; k++) {
      for (const pixel of byLuma[fromTop ? 255 - k : k]) {
        picked.push(pixel);
        if (picked.length >= wanted) break;
      }
    }
    const median = [0, 1, 2].map((c) => picked.map((p) => p[c]).sort((x, y) => x - y)[picked.length >> 1]);
    const close = picked.filter((p) => Math.hypot(p[0] - median[0], p[1] - median[1], p[2] - median[2]) < 40);
    const pool = close.length ? close : picked;
    return [0, 1, 2].map((c) => pool.reduce((sum, p) => sum + p[c], 0) / pool.length);
  };
  const white = patch(WHITE_PATCH_SHARE, true);
  const black = patch(BLACK_PATCH_SHARE, false);

  const tinted = Math.max(...white) - Math.min(...white) > 20;
  const dim = Math.min(...white) < 215;
  const lifted = Math.max(...black) > 45;
  if (!tinted && !dim && !lifted) return null;
  if (white.some((w, c) => w - black[c] < 40)) return null;

  const luts = black.map((low, c) => {
    const lut = new Uint8ClampedArray(256);
    const span = white[c] - low;
    for (let v = 0; v < 256; v++) lut[v] = ((v - low) / span) * 255;
    return lut;
  });

  const data = new Uint8ClampedArray(pixelCount * 4);
  for (let i = 0; i < pixelCount; i++) {
    const offset = i * 4;
    for (let c = 0; c < 3; c++) data[offset + c] = luts[c][Math.round(image.data[offset + c])];
    data[offset + 3] = 255;
  }
  return { width: image.width, height: image.height, data };
}

type Frame = { image: PixelBuffer; warped: boolean };

function candidateFrames(image: PixelBuffer): Frame[] {
  const frames: Frame[] = unwarpRqrCandidates(image).map((warped) => ({ image: warped, warped: true }));
  const content = contentFrame(image);
  if (content) frames.push({ image: content, warped: false });
  const square = ensureSquare(image);
  if (!content || content.width !== square.width || content.height !== square.height) {
    frames.push({ image: square, warped: false });
  }
  return frames;
}

export function decodeFromImageData(
  image: PixelBuffer,
  options?: { insets?: number[] }
): RqrDecodeResult {
  if (image.width < 21 || image.height < 21) {
    throw new Error('Image is too small to contain an RQR code.');
  }

  // Colour-corrected frames go first when the image needs it; originals stay as a fallback.
  const balanced = autoLevels(image);
  const frames = [...(balanced ? candidateFrames(balanced) : []), ...candidateFrames(image)];

  const insets = options?.insets ?? [0, 0.05, 0.1, 0.16, 0.22, 0.28];
  let lastError: Error | null = null;
  let best: RqrDecodeResult | null = null;

  for (const base of frames) {
    // A perspective-corrected frame is already cut exactly to the code; insets would crop
    // its markers off. Insets only help the rough, axis-aligned crops.
    for (const inset of base.warped ? [0] : insets) {
      const frame = inset === 0 ? base.image : cropSquare(base.image, inset);
      try {
        const decoded = decodeExactFrame(frame);
        if (
          !best ||
          (decoded.agreement ?? 0) > (best.agreement ?? 0) ||
          ((decoded.agreement ?? 0) === (best.agreement ?? 0) &&
            (decoded.detectScore ?? 999) < (best.detectScore ?? 999))
        ) {
          best = decoded;
        }
        // A v2 result already passed Reed-Solomon and the re-encode check, so it is final.
        if (decoded.version === V2_VERSION) return decoded;
        if ((decoded.agreement ?? 0) >= 0.9 && (decoded.detectScore ?? 999) <= 55) {
          return decoded;
        }
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
      }
    }
  }

  if (best) return best;
  throw lastError ?? new Error('Could not detect an RQR code in this image.');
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
  if (!ctx) {
    throw new Error('Canvas 2D context not supported');
  }
  ctx.drawImage(image, 0, 0);
  return decodeFromImageData(ctx.getImageData(0, 0, image.width, image.height));
}
