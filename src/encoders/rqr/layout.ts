import { FORMAT_BITS } from './formatInfo';

/**
 * RQR v3 symbol layout. Cell (row, col); the grid is `size` × `size`, size = 21 + 4k.
 *
 *   - Three 7×7 finder patterns (dark ring, light ring, dark 3×3 core: 1:1:3:1:1 in every
 *     direction) at the top-left, top-right and bottom-left corners, each with a 1-cell
 *     light separator. They are found by brightness alone, so colour casts don't matter.
 *   - 5×5 alignment patterns on a lattice (same positions as QR) for sizes ≥ 25. The one
 *     nearest the bottom-right corner fixes perspective; the rest correct lens distortion
 *     and curved paper on large codes.
 *   - Format information (grid size + palette mode, BCH protected), 15 black/white cells,
 *     stored twice: around the top-left finder, and split between the other two.
 *   - Four palette blocks (2×4): one cell of each of the 8 data colours, near each corner.
 *     The decoder classifies data cells against these, measured in the same photo.
 *   - Everything else is data: 8 colours, 3 bits per cell, row-major order.
 */

export const MIN_SIZE = 21;
export const SIZE_STEP = 4;
export const MAX_SIZE_INDEX = 31;
export const FINDER_SIZE = 7;
export const BITS_PER_CELL = 3;

export const SIZES = Array.from({ length: MAX_SIZE_INDEX + 1 }, (_, k) => MIN_SIZE + SIZE_STEP * k);

export function sizeIndexOf(size: number): number {
  const index = (size - MIN_SIZE) / SIZE_STEP;
  if (!Number.isInteger(index) || index < 0 || index > MAX_SIZE_INDEX) {
    throw new Error(`Unsupported RQR grid size ${size}.`);
  }
  return index;
}

export const CellKind = {
  Data: 0,
  Dark: 1,
  Light: 2,
  Format: 3,
  Palette: 4,
} as const;
export type CellKind = (typeof CellKind)[keyof typeof CellKind];

export type Layout = {
  size: number;
  /** Cell kind per index (row * size + col). */
  kinds: Uint8Array;
  /** For Format cells: which bit (0..14) of which copy (0 or 1); for Palette cells: copy * 8 + colour. */
  detail: Int16Array;
  /** Data cells in encoding order, as indices (row * size + col). */
  dataCells: number[];
  /** Centres of alignment patterns, as [row, col] of the centre cell. */
  alignments: Array<[number, number]>;
  /** Lattice coordinates used for alignment (QR positions), including the finder corners. */
  alignmentLattice: number[];
  /** Top-left cell of each palette block (2 rows × 4 cols), corners TL, TR, BL, BR. */
  paletteBlocks: Array<[number, number]>;
  /** [row, col] of each format bit, per copy. */
  formatCells: [Array<[number, number]>, Array<[number, number]>];
};

/** Alignment pattern centre coordinates; identical to QR Code for versions 2..32. */
export function alignmentLattice(size: number): number[] {
  const version = (size - 17) / 4;
  if (version < 2) return [];
  const count = Math.floor(version / 7) + 2;
  const last = size - 7;
  const step = version === 32 ? 26 : Math.ceil((size - 13) / (count * 2 - 2)) * 2;
  const positions = [6];
  for (let i = count - 2; i >= 0; i--) positions.push(last - i * step);
  return positions;
}

/** Shape of each palette reference block (v3: 2×4 = the 8 colours). */
export type PaletteBlockShape = { rows: number; cols: number };
const V3_PALETTE_BLOCK: PaletteBlockShape = { rows: 2, cols: 4 };

const layoutCache = new Map<string, Layout>();

/**
 * Layout for a grid size. `paletteBlock` lets experimental formats use larger palette
 * reference blocks; the default is v3's 2×4, and v3 always uses the default.
 */
export function layoutFor(size: number, paletteBlock: PaletteBlockShape = V3_PALETTE_BLOCK): Layout {
  const key = `${size}:${paletteBlock.rows}x${paletteBlock.cols}`;
  const cached = layoutCache.get(key);
  if (cached) return cached;
  sizeIndexOf(size);

  const kinds = new Uint8Array(size * size).fill(255);
  const detail = new Int16Array(size * size).fill(-1);
  const set = (row: number, col: number, kind: CellKind, info = -1) => {
    if (row < 0 || col < 0 || row >= size || col >= size) return;
    const index = row * size + col;
    if (kinds[index] !== 255) throw new Error(`Layout overlap at ${row},${col} (size ${size}).`);
    kinds[index] = kind;
    detail[index] = info;
  };

  // Finders and their light separators.
  for (const [top, left] of [[0, 0], [0, size - FINDER_SIZE], [size - FINDER_SIZE, 0]]) {
    for (let r = -1; r <= FINDER_SIZE; r++) {
      for (let c = -1; c <= FINDER_SIZE; c++) {
        const row = top + r;
        const col = left + c;
        if (row < 0 || col < 0 || row >= size || col >= size) continue;
        // Rings from the centre: 0-1 dark 3×3 core, 2 light, 3 dark border, 4 separator.
        const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        set(row, col, ring === 2 || ring === 4 ? CellKind.Light : CellKind.Dark);
      }
    }
  }

  // Format information: copy 0 around the top-left finder, copy 1 split TR/BL.
  const formatCells: Layout['formatCells'] = [[], []];
  for (let i = 0; i < FORMAT_BITS; i++) {
    const a: [number, number] = i < 8 ? [8, i] : [14 - i, 8];
    const b: [number, number] = i < 8 ? [8, size - 1 - i] : [size - 15 + i, 8];
    formatCells[0].push(a);
    formatCells[1].push(b);
    set(a[0], a[1], CellKind.Format, i);
    set(b[0], b[1], CellKind.Format, FORMAT_BITS + i);
  }

  // Alignment patterns at every lattice crossing not covered by a finder.
  const lattice = alignmentLattice(size);
  const alignments: Array<[number, number]> = [];
  const last = lattice[lattice.length - 1];
  for (const row of lattice) {
    for (const col of lattice) {
      if ((row === 6 && col === 6) || (row === 6 && col === last) || (row === last && col === 6)) continue;
      alignments.push([row, col]);
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          set(row + r, col + c, Math.max(Math.abs(r), Math.abs(c)) === 1 ? CellKind.Light : CellKind.Dark);
        }
      }
    }
  }

  // Palette reference blocks near each corner.
  const paletteBlocks: Array<[number, number]> = [
    [9, 9],
    [9, size - paletteBlock.cols],
    [size - paletteBlock.rows, 9],
    [size - paletteBlock.rows, size - paletteBlock.cols],
  ];
  const blockCells = paletteBlock.rows * paletteBlock.cols;
  paletteBlocks.forEach(([top, left], copy) => {
    for (let colour = 0; colour < blockCells; colour++) {
      set(top + Math.floor(colour / paletteBlock.cols), left + (colour % paletteBlock.cols), CellKind.Palette, copy * blockCells + colour);
    }
  });

  const dataCells: number[] = [];
  for (let index = 0; index < kinds.length; index++) {
    if (kinds[index] === 255) {
      kinds[index] = CellKind.Data;
      dataCells.push(index);
    }
  }

  const layout = { size, kinds, detail, dataCells, alignments, alignmentLattice: lattice, paletteBlocks, formatCells };
  layoutCache.set(key, layout);
  return layout;
}

/** Bytes the data cells can carry (3 bits per cell, packed 8 bits per byte). */
export function capacityBytes(size: number): number {
  return Math.floor((layoutFor(size).dataCells.length * BITS_PER_CELL) / 8);
}

/** The 8 data colours: index bits are (red, green, blue), each fully off or on. */
export const PALETTE: Array<[number, number, number]> = Array.from({ length: 8 }, (_, i) => [
  i & 4 ? 255 : 0,
  i & 2 ? 255 : 0,
  i & 1 ? 255 : 0,
]);
