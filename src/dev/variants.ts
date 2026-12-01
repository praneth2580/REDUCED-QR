/**
 * Formats the dev workbench compares: v3 (live) and the v4 palette experiments, behind
 * one interface for encoding, decoding and measuring cell misreads against ground truth.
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
  readSymbolV4,
} from '../encoders/rqr/v4/codec';
import { paletteFor } from '../encoders/rqr/v4/palette';
import type { PayloadMode } from '../encoders/rqr/payload';

export type VariantId = 'v3' | 'v4-8' | 'v4-16' | 'v4-64';

export type EncodedVariant = {
  grid: string[][];
  gridSize: number;
  bitsPerCell: number;
  colours: number;
  dataBytes: number;
  recoverable: number;
  encoding: PayloadMode;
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

/** Runs the real decoder, also scoring cell classification at the true size. */
function measured<T extends { text: string; corrected: number }>(
  image: PixelBuffer,
  read: (size: number, cell: CellReader, dx: number, dy: number) => T,
  classify: (size: number, cell: CellReader, dx: number, dy: number) => number[],
  truth?: EncodedVariant
): ImageDecode {
  let best: number | null = null;
  const reader = (size: number, cell: CellReader, dx: number, dy: number) => {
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
    const result = decodeImageWith(image, reader);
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

function v4Variant(id: VariantId, mode: number): Variant {
  const spec = paletteFor(mode);
  return {
    id,
    label: `v4 · ${spec.name}`,
    live: false,
    encode(text) {
      const e = encodeV4(text, mode);
      return {
        grid: e.grid,
        gridSize: e.gridSize,
        bitsPerCell: spec.bits,
        colours: spec.colours.length,
        dataBytes: e.dataBytes,
        recoverable: e.recoverable,
        encoding: e.encoding,
        truth: e.dataLabels,
      };
    },
    decodeGrid: (grid) => decodeFromGridV4(grid).text,
    decodeImage: (image, truth) =>
      measured(
        image,
        readSymbolV4,
        (size, cell, dx, dy) => classifyCellsV4(size, spec, cell, dx, dy),
        truth
      ),
  };
}

export const VARIANTS: Variant[] = [
  {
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
        truth: v3Truth(e.grid),
      };
    },
    decodeGrid: (grid) => decodeFromGrid(grid).text,
    decodeImage: (image, truth) => measured(image, readSymbol, classifyCells, truth),
  },
  v4Variant('v4-8', 0),
  v4Variant('v4-16', 1),
  v4Variant('v4-64', 2),
];

export const variantById = (id: VariantId) => VARIANTS.find((v) => v.id === id) as Variant;
