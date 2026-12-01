import { describe, expect, it } from 'vitest';
import { encode } from './v1.encoder';
import { decodeFromImageData } from './v1.decoder';
import { cameraShot, rng } from '../../test/helpers';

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

  // Phone cameras do not deliver the colours the code was printed with: tone curves,
  // contrast/saturation boosts and exposure move the mid levels (85, 170) a long way.
  it('decodes through a phone camera tone curve (gamma, contrast, saturation)', () => {
    const shot = cameraShot(encode(LONG).grid, { tone: { gamma: 1.15, contrast: 1.25, saturation: 1.3 }, chroma420: true });
    expect(decodeFromImageData(shot).text).toBe(LONG);
  });

  it('decodes an overexposed screen', () => {
    const shot = cameraShot(encode(LONG).grid, { light: [1, 1, 1], exposure: 1.35, chroma420: true });
    expect(decodeFromImageData(shot).text).toBe(LONG);
  });

  it('decodes with a glare hotspot over part of the code', () => {
    const glare = { x: 420, y: 220, radius: 80, strength: 0.25 };
    expect(decodeFromImageData(cameraShot(encode(LONG).grid, { glare, chroma420: true })).text).toBe(LONG);
  });

  it('decodes a code with no white margin on a dark background (black marker merges in)', () => {
    const corners: Array<[number, number]> = [[176, 128], [502, 152], [128, 512], [512, 526]];
    const shot = cameraShot(encode(LONG).grid, { corners, paper: 0, light: [1, 1, 1], chroma420: true });
    expect(decodeFromImageData(shot).text).toBe(LONG);
  });

  it('decodes a dense 73×73 code (grid size is not taken on trust from the markers)', () => {
    const random = rng(5);
    const alphabet = 'abcdefghijklmnopqrstuvwxyz .,ABCDEFGHIJ0123456789';
    const text = Array.from({ length: 3200 }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');
    const encoded = encode(text);
    expect(encoded.gridSize).toBe(73);
    const corners: Array<[number, number]> = [[60, 70], [580, 60], [70, 590], [585, 585]];
    const shot = cameraShot(encoded.grid, { corners, paper: 0.03, noise: 8 });
    expect(decodeFromImageData(shot).text).toBe(text);
  });
});
