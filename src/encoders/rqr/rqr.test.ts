import { describe, expect, it } from 'vitest';
import { RqrCapacityError, encode, encodeLegacyV1 } from './v1.encoder';
import { decodeFromGrid, decodeFromImageData } from './v1.decoder';
import { boxBlur, damageBlock, damageCells, mapPixels, renderGrid, rng, rotate90 } from '../../test/helpers';

const SHORT = 'Hello, RQR world! 1234567890';
const LONG = 'The quick brown fox jumps over the lazy dog. '.repeat(20);

describe('RQR encode → decode (grid)', () => {
  it.each([
    ['short ASCII', SHORT],
    ['long text', LONG],
    ['single character', 'x'],
    ['accents', 'héllo café'],
    ['Devanagari', 'नमस्ते'],
    ['emoji', 'hi 😀 🎉'],
    ['newlines and tabs', 'line1\nline2\ttab'],
  ])('round-trips %s', (_, text) => {
    const encoded = encode(text);
    const decoded = decodeFromGrid(encoded.grid);
    expect(decoded.text).toBe(text);
    expect(decoded.version).toBe(2);
    expect(decoded.gridSize).toBe(encoded.gridSize);
    expect(decoded.corrected).toBe(0);
  });

  it('always reserves at least 25% of each block for error correction', () => {
    for (const text of [SHORT, LONG, 'a'.repeat(3000) + LONG]) {
      expect(encode(text).recoverable).toBeGreaterThanOrEqual(0.12);
    }
  });

  it('rejects empty and oversized input', () => {
    expect(() => encode('')).toThrow();
    const random = rng(3);
    const noise = Array.from({ length: 20000 }, () => String.fromCharCode(33 + Math.floor(random() * 90))).join('');
    expect(() => encode(noise)).toThrow(RqrCapacityError);
  });

  it('still decodes codes made with the original v1 format', () => {
    for (const text of [SHORT, LONG]) {
      const decoded = decodeFromGrid(encodeLegacyV1(text).grid);
      expect(decoded.text).toBe(text);
      expect(decoded.version).toBe(1);
    }
  });
});

describe('RQR error correction', () => {
  it.each([
    ['short text', SHORT, 0.15],
    ['long text', LONG, 0.06],
  ])('recovers %s with %s of cells repainted, every time', (_, text, fraction) => {
    const encoded = encode(text);
    const random = rng(1234);
    for (let t = 0; t < 25; t++) {
      const decoded = decodeFromGrid(damageCells(encoded.grid, fraction, random));
      expect(decoded.text).toBe(text);
      expect(decoded.corrected).toBeGreaterThan(0);
    }
  });

  it('recovers when a solid block of cells is wiped out (smudge over the start of the data)', () => {
    const encoded = encode(SHORT);
    const decoded = decodeFromGrid(damageBlock(encoded.grid, 3, 3, 7));
    expect(decoded.text).toBe(SHORT);
  });

  it('reports damage it cannot repair instead of returning wrong text', () => {
    const encoded = encode(LONG);
    const random = rng(99);
    for (let t = 0; t < 10; t++) {
      const damaged = damageCells(encoded.grid, 0.4, random);
      let text: string | null = null;
      try {
        text = decodeFromGrid(damaged).text;
      } catch {
        text = null;
      }
      if (text !== null) expect(text).toBe(LONG);
    }
  });
});

describe('RQR encode → decode (rendered image)', () => {
  const encoded = encode(SHORT);
  const image = renderGrid(encoded.grid);

  it('decodes a clean render', () => {
    expect(decodeFromImageData(image).text).toBe(SHORT);
  });

  it('decodes a long message in a large grid', () => {
    expect(decodeFromImageData(renderGrid(encode(LONG).grid, 6)).text).toBe(LONG);
  });

  it('decodes when rotated 90° and 180°', () => {
    expect(decodeFromImageData(rotate90(image)).text).toBe(SHORT);
    expect(decodeFromImageData(rotate90(rotate90(image))).text).toBe(SHORT);
  });

  it('decodes a blurred image', () => {
    expect(decodeFromImageData(boxBlur(image, 2)).text).toBe(SHORT);
  });

  it('decodes tiny cells (3 px)', () => {
    expect(decodeFromImageData(renderGrid(encoded.grid, 3, 15)).text).toBe(SHORT);
  });

  it('decodes with sensor noise', () => {
    const random = rng(5);
    const noisy = mapPixels(image, ([r, g, b]) => [r, g, b].map((v) => v + (random() - 0.5) * 60) as [number, number, number]);
    expect(decodeFromImageData(noisy).text).toBe(SHORT);
  });

  it.each([
    ['dim + warm tint (indoor bulb)', ([r, g, b]: number[]) => [r * 0.6 + 20, g * 0.51 + 20, b * 0.42 + 20]],
    ['cool tint (shade)', ([r, g, b]: number[]) => [r * 0.75 + 10, g * 0.85 + 10, b * 0.95 + 15]],
    ['washed out (low contrast)', ([r, g, b]: number[]) => [r * 0.6 + 70, g * 0.6 + 70, b * 0.6 + 70]],
  ])('decodes under %s', (_, light) => {
    const lit = mapPixels(image, (rgb) => light(rgb) as [number, number, number]);
    expect(decodeFromImageData(lit).text).toBe(SHORT);
  });

  it('does not invent a result from an image without a code', () => {
    const random = rng(8);
    const noise = mapPixels(image, () => [random() * 255, random() * 255, random() * 255]);
    expect(() => decodeFromImageData(noise)).toThrow();
  });
});
