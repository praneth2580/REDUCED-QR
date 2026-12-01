import { describe, expect, it } from 'vitest';
import { SIZES } from '../layout';
import { encode as encodeV3 } from '../encoder';
import { decodeFromGrid } from '../decoder';
import { PALETTES, expectedColours, levelsOf, paletteIndex } from './palette';
import {
  decodeAnyImage,
  decodeFromGridV4,
  decodeFromImageDataV4,
  encodeV4,
  layoutV4,
} from './codec';
import { cameraShot } from '../../../test/helpers';

const LONG = 'The quick brown fox jumps over the lazy dog. '.repeat(25);

describe('v4 palettes', () => {
  it('have 8, 16 and 64 colours at 3, 4 and 6 bits per cell', () => {
    expect(PALETTES.map((p) => [p.colours.length, p.bits])).toEqual([
      [8, 3],
      [16, 4],
      [64, 6],
    ]);
  });

  it('8 colours are exactly v3’s colours, in the same order', () => {
    expect(PALETTES[0].colours).toEqual(
      Array.from({ length: 8 }, (_, i) => [i & 4 ? 255 : 0, i & 2 ? 255 : 0, i & 1 ? 255 : 0])
    );
  });

  it('maps indexes to channel levels and back', () => {
    for (const spec of PALETTES) {
      for (let i = 0; i < spec.colours.length; i++)
        expect(paletteIndex(spec.levels, ...levelsOf(spec.levels, i))).toBe(i);
    }
  });

  it('lays out every grid size with each palette’s reference blocks', () => {
    for (const spec of PALETTES)
      for (const size of SIZES) expect(() => layoutV4(size, spec)).not.toThrow();
  });

  it('predicts the 48 unreferenced 64-colour entries from the 16 references (ideal camera)', () => {
    const spec = PALETTES[2];
    const predicted = expectedColours(
      spec,
      spec.calibration.map((i) => spec.colours[i])
    );
    for (let i = 0; i < spec.colours.length; i++) {
      for (let ch = 0; ch < 3; ch++)
        expect(Math.abs(predicted[i][ch] - spec.colours[i][ch])).toBeLessThan(2);
    }
  });
});

describe('v4 codec', () => {
  it.each(PALETTES.map((p) => [p.name, p.mode] as const))('round-trips with %s', (_, mode) => {
    for (const text of ['x', 'https://example.com/products/12345?ref=qr', 'hi 😀', LONG]) {
      expect(decodeFromGridV4(encodeV4(text, mode).grid).text).toBe(text);
    }
  });

  it('8-colour v4 picks the same grid as v3; more colours give smaller grids', () => {
    const sizes = PALETTES.map((p) => encodeV4(LONG, p.mode).gridSize);
    expect(sizes[0]).toBe(encodeV3(LONG).gridSize);
    expect(sizes[1]).toBeLessThan(sizes[0]);
    expect(sizes[2]).toBeLessThan(sizes[1]);
  });

  it('keeps v3 and v4 codes apart', () => {
    expect(() => decodeFromGridV4(encodeV3(LONG).grid)).toThrow();
    expect(() => decodeFromGrid(encodeV4(LONG, 0).grid)).toThrow();
  });

  it.each(PALETTES.map((p) => [p.name, p.mode] as const))(
    'decodes a camera-like photo with %s',
    (_, mode) => {
      const encoded = encodeV4(LONG, mode);
      const corners: Array<[number, number]> = [
        [150, 120],
        [880, 160],
        [120, 900],
        [900, 880],
      ];
      const shot = cameraShot(encoded.grid, { size: 1024, corners, chroma420: true });
      expect(decodeFromImageDataV4(shot).text).toBe(LONG);
    }
  );
});

describe('reading any format (dev scanner)', () => {
  const corners: Array<[number, number]> = [
    [150, 120],
    [880, 160],
    [120, 900],
    [900, 880],
  ];

  it('reads a v3 code and labels it v3', () => {
    const shot = cameraShot(encodeV3(LONG).grid, { size: 1024, corners, chroma420: true });
    const result = decodeAnyImage(shot);
    expect(result.text).toBe(LONG);
    expect(result.formatLabel).toBe('v3 · 8 colours');
    expect(result.version).toBe(3);
  });

  it.each(PALETTES.map((p) => [p.name, p.mode] as const))(
    'reads a v4 %s code and labels it',
    (name, mode) => {
      const shot = cameraShot(encodeV4(LONG, mode).grid, { size: 1024, corners, chroma420: true });
      const result = decodeAnyImage(shot);
      expect(result.text).toBe(LONG);
      expect(result.formatLabel).toBe(`v4 · ${name}`);
    }
  );
});
