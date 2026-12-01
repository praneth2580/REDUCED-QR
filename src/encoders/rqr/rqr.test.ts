import { describe, expect, it } from 'vitest';
import { RqrCapacityError, encode } from './encoder';
import { decodeFromGrid, decodeFromImageData } from './decoder';
import { paintRqr, rqrLayout } from './render';
import { hexToRgb } from '../utils';
import { boxBlur, damageBlock, damageCells, mapPixels, rng, rotate90, type Image } from '../../test/helpers';

const SHORT = 'Hello, RQR world! 1234567890';
const LONG = 'The quick brown fox jumps over the lazy dog. '.repeat(20);

/** Renders exactly like the app's download: whole-pixel cells and a white quiet zone. */
function render(grid: string[][], targetPx = 600): Image {
  const layout = rqrLayout(grid.length, targetPx);
  const data = new Uint8ClampedArray(layout.size * layout.size * 4);
  const ctx = {
    fillStyle: '#000000' as string | CanvasGradient | CanvasPattern,
    fillRect(x: number, y: number, w: number, h: number) {
      const { r, g, b } = hexToRgb(String(this.fillStyle));
      for (let yy = y; yy < y + h; yy++) {
        for (let xx = x; xx < x + w; xx++) {
          const o = (yy * layout.size + xx) * 4;
          data[o] = r;
          data[o + 1] = g;
          data[o + 2] = b;
          data[o + 3] = 255;
        }
      }
    },
  };
  paintRqr(ctx, grid, layout);
  return { width: layout.size, height: layout.size, data };
}

describe('RQR v3 encode → decode (grid)', () => {
  it.each([
    ['single character', 'x'],
    ['short ASCII', SHORT],
    ['URL', 'https://example.com/products/12345?ref=qr'],
    ['long text', LONG],
    ['accents', 'héllo café'],
    ['Devanagari', 'नमस्ते'],
    ['emoji', 'hi 😀 🎉'],
  ])('round-trips %s', (_, text) => {
    const encoded = encode(text);
    const decoded = decodeFromGrid(encoded.grid);
    expect(decoded.text).toBe(text);
    expect(decoded.version).toBe(3);
    expect(decoded.gridSize).toBe(encoded.gridSize);
    expect(decoded.corrected).toBe(0);
  });

  it('only uses the 8 palette colours plus black and white', () => {
    const colours = new Set(encode(LONG).grid.flat());
    expect(colours.size).toBeLessThanOrEqual(8);
    for (const colour of colours) expect(colour).toMatch(/^#(00|ff)(00|ff)(00|ff)$/);
  });

  it('fits short messages in the smallest grid', () => {
    expect(encode('https://example.com/products/12345?ref=qr').gridSize).toBe(21);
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
});

describe('RQR v3 error correction', () => {
  it.each([
    ['short text (21×21)', SHORT, 0.06],
    ['long text', LONG, 0.05],
  ])('recovers %s with a share of data cells repainted', (_, text, fraction) => {
    const encoded = encode(text);
    const random = rng(1234);
    for (let t = 0; t < 20; t++) {
      const decoded = decodeFromGrid(damageCells(encoded.grid, fraction, random));
      expect(decoded.text).toBe(text);
      expect(decoded.corrected).toBeGreaterThan(0);
    }
  });

  it('recovers when a solid block of data cells is wiped out', () => {
    const encoded = encode(LONG);
    expect(decodeFromGrid(damageBlock(encoded.grid, 20, 20, 5)).text).toBe(LONG);
  });

  it('reports damage it cannot repair instead of returning wrong text', () => {
    const encoded = encode(LONG);
    const random = rng(99);
    for (let t = 0; t < 10; t++) {
      let text: string | null = null;
      try {
        text = decodeFromGrid(damageCells(encoded.grid, 0.4, random)).text;
      } catch {
        text = null;
      }
      if (text !== null) expect(text).toBe(LONG);
    }
  });
});

describe('RQR v3 encode → decode (rendered image)', () => {
  const encoded = encode(SHORT);
  const image = render(encoded.grid);

  it('decodes a clean render', () => {
    expect(decodeFromImageData(image).text).toBe(SHORT);
  });

  it('decodes a large dense code', () => {
    const random = rng(4);
    const text = Array.from({ length: 4000 }, () => 'abcdefghij KLMNOP0123,.'[Math.floor(random() * 23)]).join('');
    const big = encode(text);
    expect(big.gridSize).toBeGreaterThan(80);
    expect(decodeFromImageData(render(big.grid, 1000)).text).toBe(text);
  });

  it('decodes when rotated 90° and 180°', () => {
    expect(decodeFromImageData(rotate90(image)).text).toBe(SHORT);
    expect(decodeFromImageData(rotate90(rotate90(image))).text).toBe(SHORT);
  });

  it('decodes a blurred image', () => {
    expect(decodeFromImageData(boxBlur(image, 3)).text).toBe(SHORT);
  });

  it('decodes with sensor noise', () => {
    const random = rng(5);
    const noisy = mapPixels(image, ([r, g, b]) => [r, g, b].map((v) => v + (random() - 0.5) * 80) as [number, number, number]);
    expect(decodeFromImageData(noisy).text).toBe(SHORT);
  });

  it.each([
    ['dim + warm tint', ([r, g, b]: number[]) => [r * 0.6 + 20, g * 0.51 + 20, b * 0.42 + 20]],
    ['cool tint', ([r, g, b]: number[]) => [r * 0.75 + 10, g * 0.85 + 10, b * 0.95 + 15]],
    ['washed out', ([r, g, b]: number[]) => [r * 0.6 + 70, g * 0.6 + 70, b * 0.6 + 70]],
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
