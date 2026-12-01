/**
 * Formats the dev workbench compares: v3 (live) and v4 configurations, behind one
 * interface for encoding, decoding and measuring cell misreads against ground truth.
 */
import { hexToRgb } from '../encoders/utils';
import { encode } from '../encoders/rqr/encoder';
import {
  classifyCells,
  decodeFromGrid,
  decodeImageWith,
  readSymbol,
  type CellReader,
  type PixelBuffer,
} from '../encoders/rqr/decoder';
import { layoutFor } from '../encoders/rqr/layout';
import {
  classifyCellsV4,
  decodeFromGridV4,
  encodeV4,
  layoutV4,
  readSymbolV4,
  type FinderLayout,
} from '../encoders/rqr/v4/codec';
import { decodeCompactWith } from '../encoders/rqr/v4/compact';
import { PALETTES, paletteFor } from '../encoders/rqr/v4/palette';
import { PROTECTION_LEVELS } from '../encoders/rqr/v4/stream';

export type VariantId = string;

export type EncodedVariant = {
  grid: string[][];
  gridSize: number;
  bitsPerCell: number;
  colours: number;
  dataBytes: number;
  recoverable: number;
  encoding: number;
  /** Protection level used (v4), or null for v3. */
  level: number | null;
  /** Palette index of every data cell, in encoding order. */
  truth: number[];
};

export type ImageDecode = {
  ok: boolean;
  text?: string;
  corrected?: number;
  error?: string;
  ms: number;
  /** Share of data cells read as the wrong colour (best sampling attempt), if geometry was found. */
  cellErrorRate: number | null;
};

export type Variant = {
  id: VariantId;
  label: string;
  live: boolean;
  encode(text: string): EncodedVariant;
  decodeGrid(grid: string[][]): string;
  decodeImage(image: PixelBuffer, truth?: EncodedVariant): ImageDecode;
};

function v3Truth(grid: string[][]): number[] {
  const size = grid.length;
  return layoutFor(size).dataCells.map((index) => {
    const { r, g, b } = hexToRgb(grid[Math.floor(index / size)][index % size]);
    return (r ? 4 : 0) | (g ? 2 : 0) | (b ? 1 : 0);
  });
}

type Reader<T> = (size: number, cell: CellReader, dx: number, dy: number) => T;

/** Runs the real decoder, also scoring cell classification at the true size. */
function measured<T extends { text: string; corrected: number }>(
  decode: (reader: Reader<T>) => T,
  read: Reader<T>,
  classify: Reader<number[]>,
  truth?: EncodedVariant
): ImageDecode {
  let best: number | null = null;
  const reader: Reader<T> = (size, cell, dx, dy) => {
    if (truth && size === truth.gridSize) {
      try {
        const labels = classify(size, cell, dx, dy);
        const wrong =
          labels.reduce((n, label, i) => n + (label === truth.truth[i] ? 0 : 1), 0) / labels.length;
        best = best === null ? wrong : Math.min(best, wrong);
      } catch {
        // Geometry too far off to classify.
      }
    }
    return read(size, cell, dx, dy);
  };
  const started = performance.now();
  try {
    const result = decode(reader);
    return {
      ok: true,
      text: result.text,
      corrected: result.corrected,
      ms: performance.now() - started,
      cellErrorRate: best,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      ms: performance.now() - started,
      cellErrorRate: best,
    };
  }
}

export const V3_VARIANT: Variant = {
  id: 'v3',
  label: 'v3 · 8 colours (live)',
  live: true,
  encode(text) {
    const e = encode(text);
    return {
      grid: e.grid,
      gridSize: e.gridSize,
      bitsPerCell: 3,
      colours: 8,
      dataBytes: e.dataBytes,
      recoverable: e.recoverable,
      encoding: e.encoding,
      level: null,
      truth: v3Truth(e.grid),
    };
  },
  decodeGrid: (grid) => decodeFromGrid(grid).text,
  decodeImage: (image, truth) =>
    measured((reader) => decodeImageWith(image, reader), readSymbol, classifyCells, truth),
};

/** A v4 configuration: palette mode, finder layout and minimum protection level. */
export function v4Variant(mode: number, finders: FinderLayout, protection: number): Variant {
  const spec = paletteFor(mode);
  const id = `v4-${spec.colours.length}-${finders}f-p${protection}`;
  const readerFor: Reader<ReturnType<typeof readSymbolV4>> = (size, cell, dx, dy) =>
    readSymbolV4(size, cell, dx, dy, finders);
  const classify: Reader<number[]> = (size, cell, dx, dy) =>
    classifyCellsV4(size, spec, cell, dx, dy, layoutV4(size, spec.block, finders));
  return {
    id,
    label: `v4 · ${spec.colours.length} colours${finders === 2 ? ' · 2 finders' : ''}`,
    live: false,
    encode(text) {
      const e = encodeV4(text, { mode, finders, protection });
      return {
        grid: e.grid,
        gridSize: e.gridSize,
        bitsPerCell: spec.bits,
        colours: spec.colours.length,
        dataBytes: e.dataBytes,
        recoverable: e.recoverable,
        encoding: e.encoding,
        level: e.level,
        truth: e.dataLabels,
      };
    },
    decodeGrid: (grid) => decodeFromGridV4(grid).text,
    decodeImage: (image, truth) =>
      measured(
        (reader) =>
          finders === 3
            ? decodeImageWith(image, reader)
            : decodeCompactWith(image, reader, (size) => layoutV4(size, PALETTES[0].block, 2)),
        readerFor,
        classify,
        truth
      ),
  };
}

/** v3 plus every v4 palette with three and two finders, at a protection level. */
export function variantsFor(protection: number): Variant[] {
  return [
    V3_VARIANT,
    ...PALETTES.flatMap((p) => [
      v4Variant(p.mode, 3, protection),
      v4Variant(p.mode, 2, protection),
    ]),
  ];
}

export function variantById(id: VariantId): Variant {
  if (id === 'v3') return V3_VARIANT;
  const match = /^v4-(\d+)-(\d)f-p(\d)$/.exec(id);
  if (!match) throw new Error(`Unknown variant ${id}`);
  const mode = PALETTES.findIndex((p) => p.colours.length === Number(match[1]));
  return v4Variant(mode, Number(match[2]) as FinderLayout, Number(match[3]));
}

export { PROTECTION_LEVELS };
