import { describe, expect, it } from 'vitest';
import { encode } from './encoder';
import { decodeFromImageData } from './decoder';
import { cameraShot, rng } from '../../test/helpers';

// Synthetic phone photos of a printed code: perspective tilt, a white paper margin (the
// quiet zone) on a dark desk, warm light with vignetting, sensor noise.
describe('decoding camera-like photos', () => {
  const SHORT = 'Hello from the live scanner! https://example.com/rqr';
  const LONG = 'The quick brown fox jumps over the lazy dog. '.repeat(12);
  const random = rng(5);
  const alphabet = 'abcdefghijklmnopqrstuvwxyz .,ABCDEFGHIJ0123456789';
  const DENSE = Array.from({ length: 3200 }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');

  it('decodes a tilted code under warm light on a dark desk', () => {
    expect(decodeFromImageData(cameraShot(encode(SHORT).grid)).text).toBe(SHORT);
  });

  it('decodes a larger code the same way', () => {
    const encoded = encode(LONG);
    expect(encoded.gridSize).toBeGreaterThan(21);
    expect(decodeFromImageData(cameraShot(encoded.grid)).text).toBe(LONG);
  });

  it('decodes video-quality colour (4:2:0 chroma)', () => {
    expect(decodeFromImageData(cameraShot(encode(LONG).grid, { chroma420: true })).text).toBe(LONG);
  });

  it('ignores coloured objects lying next to the code', () => {
    expect(decodeFromImageData(cameraShot(encode(SHORT).grid, { clutter: true })).text).toBe(SHORT);
  });

  it('decodes when the photo is rotated (code held sideways)', () => {
    const corners: Array<[number, number]> = [[500, 140], [490, 500], [150, 135], [140, 495]];
    expect(decodeFromImageData(cameraShot(encode(SHORT).grid, { corners })).text).toBe(SHORT);
  });

  it('decodes a 40% perspective tilt (finder-edge fit, no alignment pattern needed)', () => {
    const corners: Array<[number, number]> = [[205, 128], [497, 166], [128, 512], [512, 535]];
    expect(decodeFromImageData(cameraShot(encode(SHORT).grid, { corners })).text).toBe(SHORT);
  });

  it('decodes a small code in a big frame', () => {
    const corners: Array<[number, number]> = [[250, 240], [395, 245], [245, 390], [392, 392]];
    expect(decodeFromImageData(cameraShot(encode(SHORT).grid, { corners })).text).toBe(SHORT);
  });

  it('decodes through a phone camera tone curve (gamma, contrast, saturation)', () => {
    const shot = cameraShot(encode(LONG).grid, { tone: { gamma: 1.15, contrast: 1.25, saturation: 1.3 }, chroma420: true });
    expect(decodeFromImageData(shot).text).toBe(LONG);
  });

  it('decodes an overexposed screen', () => {
    const shot = cameraShot(encode(LONG).grid, { light: [1, 1, 1], exposure: 1.35, chroma420: true });
    expect(decodeFromImageData(shot).text).toBe(LONG);
  });

  it('decodes with strong glare over part of the code', () => {
    const glare = { x: 420, y: 220, radius: 120, strength: 0.5 };
    expect(decodeFromImageData(cameraShot(encode(LONG).grid, { glare, chroma420: true })).text).toBe(LONG);
  });

  it('decodes a dense code with lens distortion (alignment-pattern correction)', () => {
    const encoded = encode(DENSE);
    expect(encoded.gridSize).toBeGreaterThan(60);
    const corners: Array<[number, number]> = [[40, 50], [990, 40], [50, 980], [985, 990]];
    const shot = cameraShot(encoded.grid, { size: 1024, corners, paper: 0.03, noise: 8, barrel: 0.03 });
    expect(decodeFromImageData(shot).text).toBe(DENSE);
  });

  it('decodes a dense code under a 40% perspective tilt', () => {
    const corners: Array<[number, number]> = [[200, 60], [930, 120], [60, 960], [960, 1000]];
    const shot = cameraShot(encode(DENSE).grid, { size: 1024, corners, paper: 0.03, noise: 8 });
    expect(decodeFromImageData(shot).text).toBe(DENSE);
  });

  it('finds nothing in a photo of an empty desk', () => {
    const blank = cameraShot([['#000000']], { corners: [[-50, -50], [-40, -50], [-50, -40], [-40, -40]], paper: 0, clutter: true });
    expect(() => decodeFromImageData(blank)).toThrow();
  });
});
