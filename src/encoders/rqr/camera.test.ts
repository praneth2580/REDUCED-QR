import { describe, expect, it } from 'vitest';
import { encode } from './v1.encoder';
import { decodeFromImageData } from './v1.decoder';
import { cameraShot } from '../../test/helpers';

// Synthetic phone photos: these reproduce the frames the live scanner failed on before the
// marker-first finder (warm light turned white paper "red"; a dark desk merged with the code).
describe('decoding camera-like photos', () => {
  const SHORT = 'Hello from the live scanner! https://example.com/rqr';
  const LONG = 'The quick brown fox jumps over the lazy dog. '.repeat(12);

  it('decodes a tilted code under warm light on a dark desk', () => {
    expect(decodeFromImageData(cameraShot(encode(SHORT).grid)).text).toBe(SHORT);
  });

  it('decodes a denser 33×33 code the same way', () => {
    const encoded = encode(LONG);
    expect(encoded.gridSize).toBeGreaterThan(21);
    expect(decodeFromImageData(cameraShot(encoded.grid)).text).toBe(LONG);
  });

  it('decodes a 33×33 code from video-quality colour (4:2:0)', () => {
    // Regression: smeared colour let a dark data cell pass as the black corner marker.
    const shot = cameraShot(encode(LONG).grid, { chroma420: true });
    expect(decodeFromImageData(shot).text).toBe(LONG);
  });

  it('ignores red/green/blue objects lying next to the code', () => {
    expect(decodeFromImageData(cameraShot(encode(SHORT).grid, { clutter: true })).text).toBe(SHORT);
  });

  it('decodes when the photo is rotated (code held sideways)', () => {
    const corners: Array<[number, number]> = [[500, 140], [490, 500], [150, 135], [140, 495]];
    expect(decodeFromImageData(cameraShot(encode(SHORT).grid, { corners })).text).toBe(SHORT);
  });

  it('decodes under cool daylight from a window', () => {
    expect(decodeFromImageData(cameraShot(encode(SHORT).grid, { light: [0.7, 0.82, 0.95] })).text).toBe(SHORT);
  });

  it('decodes a small code in a big frame', () => {
    const corners: Array<[number, number]> = [[250, 240], [395, 245], [245, 390], [392, 392]];
    expect(decodeFromImageData(cameraShot(encode(SHORT).grid, { corners })).text).toBe(SHORT);
  });

  it('finds nothing in a photo of an empty desk', () => {
    const blank = cameraShot([['#000000']], { corners: [[-50, -50], [-40, -50], [-50, -40], [-40, -40]], paper: 0, clutter: true });
    expect(() => decodeFromImageData(blank)).toThrow();
  });
});
