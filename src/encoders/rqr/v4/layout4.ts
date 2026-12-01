/**
 * v4 layouts. "3 finders" is v3's structure (with the palette block shape of the chosen
 * palette). "2 finders" (compact) keeps only the top-left and bottom-right finders,
 * freeing 64 cells — about 15% of a 21×21 code:
 *   - format copy A sits around the top-left finder (as in v3); copy B mirrors it around
 *     the bottom-right finder;
 *   - alignment patterns use QR's lattice minus the two finder corners;
 *   - palette blocks sit near each corner, clear of finders and format.
 */
import { FORMAT_BITS } from '../formatInfo';
import {
  CellKind,
  FINDER_SIZE,
  alignmentLattice,
  layoutFor,
  sizeIndexOf,
  type Layout,
  type PaletteBlockShape,
} from '../layout';

export type FinderLayout = 2 | 3;

const cache = new Map<string, Layout>();

export function layoutV4(size: number, block: PaletteBlockShape, finders: FinderLayout): Layout {
  if (finders === 3) return layoutFor(size, block);
  const key = `${size}:${block.rows}x${block.cols}`;
  const cached = cache.get(key);
  if (cached) return cached;
  sizeIndexOf(size);

  const kinds = new Uint8Array(size * size).fill(255);
  const detail = new Int16Array(size * size).fill(-1);
  const set = (row: number, col: number, kind: CellKind, info = -1) => {
    if (row < 0 || col < 0 || row >= size || col >= size) return;
    const index = row * size + col;
    if (kinds[index] !== 255)
      throw new Error(`Compact layout overlap at ${row},${col} (size ${size}).`);
    kinds[index] = kind;
    detail[index] = info;
  };

  for (const [top, left] of [
    [0, 0],
    [size - FINDER_SIZE, size - FINDER_SIZE],
  ]) {
    for (let r = -1; r <= FINDER_SIZE; r++) {
      for (let c = -1; c <= FINDER_SIZE; c++) {
        const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        set(top + r, left + c, ring === 2 || ring === 4 ? CellKind.Light : CellKind.Dark);
      }
    }
  }

  const formatCells: Layout['formatCells'] = [[], []];
  for (let i = 0; i < FORMAT_BITS; i++) {
    const a: [number, number] = i < 8 ? [8, i] : [14 - i, 8];
    const b: [number, number] = [size - 1 - a[0], size - 1 - a[1]];
    formatCells[0].push(a);
    formatCells[1].push(b);
    set(a[0], a[1], CellKind.Format, i);
    set(b[0], b[1], CellKind.Format, FORMAT_BITS + i);
  }

  const lattice = alignmentLattice(size);
  const last = lattice[lattice.length - 1];
  const alignments: Array<[number, number]> = [];
  for (const row of lattice) {
    for (const col of lattice) {
      if ((row === 6 && col === 6) || (row === last && col === last)) continue;
      alignments.push([row, col]);
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++)
          set(
            row + r,
            col + c,
            Math.max(Math.abs(r), Math.abs(c)) === 1 ? CellKind.Light : CellKind.Dark
          );
      }
    }
  }

  const paletteBlocks: Array<[number, number]> = [
    [9, 9],
    [0, size - block.cols],
    [size - block.rows, 0],
    [size - 9 - block.rows, size - block.cols],
  ];
  const blockCells = block.rows * block.cols;
  paletteBlocks.forEach(([top, left], copy) => {
    for (let i = 0; i < blockCells; i++)
      set(
        top + Math.floor(i / block.cols),
        left + (i % block.cols),
        CellKind.Palette,
        copy * blockCells + i
      );
  });

  const dataCells: number[] = [];
  for (let index = 0; index < kinds.length; index++) {
    if (kinds[index] === 255) {
      kinds[index] = CellKind.Data;
      dataCells.push(index);
    }
  }
  const layout = {
    size,
    kinds,
    detail,
    dataCells,
    alignments,
    alignmentLattice: lattice,
    paletteBlocks,
    formatCells,
  };
  cache.set(key, layout);
  return layout;
}
