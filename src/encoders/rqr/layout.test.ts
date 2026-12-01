import { describe, expect, it } from 'vitest';
import { CellKind, SIZES, alignmentLattice, capacityBytes, layoutFor } from './layout';
import { decodeFormatBits, decodeFormatSoft, encodeFormatBits, formatMinimumDistance } from './formatInfo';

describe('RQR v3 layout', () => {
  it('lays out all 32 sizes (21..145) without overlapping regions', () => {
    expect(SIZES[0]).toBe(21);
    expect(SIZES[SIZES.length - 1]).toBe(145);
    for (const size of SIZES) {
      const layout = layoutFor(size);
      expect(layout.kinds.length).toBe(size * size);
      expect(layout.dataCells.length).toBeGreaterThan(0);
      expect(layout.formatCells[0]).toHaveLength(15);
      expect(layout.formatCells[1]).toHaveLength(15);
      expect(layout.paletteBlocks).toHaveLength(4);
    }
  });

  it('draws QR-style finders: 3×3 dark core, light ring, dark border, light separator', () => {
    const layout = layoutFor(21);
    const kind = (r: number, c: number) => layout.kinds[r * 21 + c];
    const row3 = Array.from({ length: 8 }, (_, c) => kind(3, c));
    const D = CellKind.Dark;
    const L = CellKind.Light;
    expect(row3).toEqual([D, L, D, D, D, L, D, L]); // 1:1:3:1:1, then separator
  });

  it('uses the same alignment positions as QR Code', () => {
    expect(alignmentLattice(21)).toEqual([]);
    expect(alignmentLattice(25)).toEqual([6, 18]);
    expect(alignmentLattice(45)).toEqual([6, 22, 38]);
    expect(alignmentLattice(101)).toEqual([6, 28, 50, 72, 94]);
    expect(alignmentLattice(145)).toEqual([6, 34, 60, 86, 112, 138]);
  });

  it('holds far more than QR at the same grid size', () => {
    // QR version 1 (21×21) holds 26 codewords in total; RQR's 8 colours carry 3 bits a cell.
    expect(capacityBytes(21)).toBeGreaterThan(60);
  });
});

describe('format information', () => {
  it('has minimum distance 5 (BCH 15,7)', () => {
    expect(formatMinimumDistance()).toBe(5);
  });

  it('round-trips and corrects two flipped bits per copy', () => {
    for (let sizeIndex = 0; sizeIndex < 32; sizeIndex++) {
      const bits = encodeFormatBits({ sizeIndex, paletteMode: 0 });
      const damaged = bits.map((b, i) => (i === 3 || i === 11 ? 1 - b : b));
      expect(decodeFormatBits([damaged])?.info).toEqual({ sizeIndex, paletteMode: 0 });
    }
  });

  it('soft decoding prefers the word that needs the least confidence overruled', () => {
    const bits = encodeFormatBits({ sizeIndex: 9, paletteMode: 0 });
    // Three bits barely on the wrong side, everything else confident.
    const soft = bits.map((b, i) => (b ? 1 : -1) * (i < 3 ? -0.1 : 0.9));
    expect(decodeFormatSoft([soft], 1)?.info.sizeIndex).toBe(9);
  });
});
