import { describe, expect, it } from 'vitest';
import { SIZES } from '../layout';
import { encode as encodeV3 } from '../encoder';
import { decodeFromGrid } from '../decoder';
import { encodePayload } from '../payload';
import { PALETTES, expectedColours, levelsOf, paletteIndex } from './palette';
import {
  decodeAnyImage,
  decodeFromGridV4,
  decodeFromImageDataV4,
  encodeV4,
  layoutV4,
} from './codec';
import { crc32 } from './crc32';
import { PAYLOAD_DICTIONARY, decodePayloadV4, encodePayloadV4 } from './payload4';
import {
  PROTECTION_LEVELS,
  RqrStreamError,
  buildStream,
  payloadCapacity,
  readStream,
} from './stream';
import { cameraShot, damageCells, rng } from '../../../test/helpers';

const LONG = 'The quick brown fox jumps over the lazy dog. '.repeat(25);
const URL_TEXT = 'https://example.com/products/12345?ref=qr';
const corners: Array<[number, number]> = [
  [150, 120],
  [880, 160],
  [120, 900],
  [900, 880],
];

describe('v4 palettes', () => {
  it('have 8, 16 and 64 colours at 3, 4 and 6 bits per cell', () => {
    expect(PALETTES.map((p) => [p.colours.length, p.bits])).toEqual([
      [8, 3],
      [16, 4],
      [64, 6],
    ]);
  });

  it('maps indexes to channel levels and back', () => {
    for (const spec of PALETTES) {
      for (let i = 0; i < spec.colours.length; i++)
        expect(paletteIndex(spec.levels, ...levelsOf(spec.levels, i))).toBe(i);
    }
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

describe('v4 layouts', () => {
  it('lay out every grid size with three and with two finders', () => {
    for (const spec of PALETTES) {
      for (const size of SIZES) {
        expect(() => layoutV4(size, spec.block, 3)).not.toThrow();
        expect(() => layoutV4(size, spec.block, 2)).not.toThrow();
      }
    }
  });

  it('two finders free 64 cells for data', () => {
    for (const spec of PALETTES) {
      expect(
        layoutV4(21, spec.block, 2).dataCells.length - layoutV4(21, spec.block, 3).dataCells.length
      ).toBe(64);
    }
  });
});

describe('v4 stream: no header blocks, protection levels, CRC', () => {
  it('fits much more than v3 in a 21×21 code', () => {
    // v3 spends 24 bytes on two header blocks; v4 spends ~5 inside the protected data.
    expect(payloadCapacity(70, 0)).toBeGreaterThanOrEqual(34 + 12);
  });

  it('round-trips at every protection level and reports the level used', () => {
    const payload = Uint8Array.from({ length: 40 }, (_, i) => (i * 37) & 0xff);
    PROTECTION_LEVELS.forEach((_, level) => {
      if (payloadCapacity(200, level) < payload.length) return;
      const read = readStream(buildStream(payload, 200, level), 200);
      expect(read.level).toBe(level);
      expect(Array.from(read.payload)).toEqual(Array.from(payload));
    });
  });

  it('higher protection survives more damage', () => {
    const payload = Uint8Array.from({ length: 30 }, (_, i) => i);
    const random = rng(4);
    const damage = (bytes: Uint8Array, count: number) => {
      const out = bytes.slice();
      for (let k = 0; k < count; k++) out[Math.floor(random() * out.length)] ^= 0x5a;
      return out;
    };
    const capacity = 120;
    expect(() => readStream(damage(buildStream(payload, capacity, 3), 25), capacity)).not.toThrow();
    expect(() => readStream(damage(buildStream(payload, capacity, 0), 25), capacity)).toThrow(
      RqrStreamError
    );
  });

  it('CRC-32 matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});

describe('v4 dictionary payload', () => {
  it.each([
    URL_TEXT,
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'WIFI:T:WPA;S:Corner Cafe Guest;P:espresso-and-croissants-2024;;',
    'mailto:sam.rivera@example.com',
  ])('shrinks %s and round-trips', (text) => {
    const v4 = encodePayloadV4(text);
    expect(v4.mode).toBe(PAYLOAD_DICTIONARY);
    expect(v4.bytes.length).toBeLessThan(encodePayload(text).bytes.length);
    expect(decodePayloadV4(v4.bytes).text).toBe(text);
  });

  it('never does worse than v3 modes and round-trips any Unicode', () => {
    for (const text of ['Plain sentence.', 'hi 😀 नमस्ते', LONG, 'Àÿ weird bytes']) {
      expect(encodePayloadV4(text).bytes.length).toBeLessThanOrEqual(
        encodePayload(text).bytes.length
      );
      expect(decodePayloadV4(encodePayloadV4(text).bytes).text).toBe(text);
    }
  });
});

describe('v4 codec', () => {
  const configs = PALETTES.flatMap((p) =>
    [3, 2].map((finders) => [p.name, finders, p.mode] as const)
  );

  it.each(configs)('round-trips with %s, %i finders', (_, finders, mode) => {
    for (const text of ['x', URL_TEXT, 'hi 😀', LONG]) {
      expect(decodeFromGridV4(encodeV4(text, { mode, finders: finders as 2 | 3 }).grid).text).toBe(
        text
      );
    }
  });

  it('fits a link in a smaller share of the code than v3', () => {
    const v3 = encodeV3(URL_TEXT);
    const v4 = encodeV4(URL_TEXT, { mode: 0 });
    expect(v4.gridSize).toBe(v3.gridSize);
    expect(v4.recoverable).toBeGreaterThan(v3.recoverable);
  });

  it('raises protection when the grid has room, and respects a requested minimum', () => {
    const standard = encodeV4('Hi', { mode: 0, protection: 0 });
    expect(standard.level).toBe(3);
    const maxed = encodeV4(LONG, { mode: 0, protection: 3 });
    expect(maxed.level).toBe(3);
    expect(maxed.gridSize).toBeGreaterThan(encodeV4(LONG, { mode: 0, protection: 0 }).gridSize);
  });

  it('keeps v3 and v4 codes apart', () => {
    expect(() => decodeFromGridV4(encodeV3(LONG).grid)).toThrow();
    expect(() => decodeFromGrid(encodeV4(LONG, 0).grid)).toThrow();
  });

  it('repairs damaged cells', () => {
    const encoded = encodeV4(LONG, { mode: 1 });
    expect(decodeFromGridV4(damageCells(encoded.grid, 0.04, rng(3))).text).toBe(LONG);
  });

  it.each(configs)('decodes a camera-like photo with %s, %i finders', (_, finders, mode) => {
    const encoded = encodeV4(LONG, { mode, finders: finders as 2 | 3 });
    const shot = cameraShot(encoded.grid, { size: 1024, corners, chroma420: true });
    expect(decodeFromImageDataV4(shot).text).toBe(LONG);
  });
});

describe('reading any format (dev scanner)', () => {
  it('reads a v3 code and labels it v3', () => {
    const result = decodeAnyImage(
      cameraShot(encodeV3(LONG).grid, { size: 1024, corners, chroma420: true })
    );
    expect(result.text).toBe(LONG);
    expect(result.formatLabel).toBe('v3 · 8 colours');
  });

  it('reads v4 codes with three and two finders and labels them', () => {
    const three = decodeAnyImage(
      cameraShot(encodeV4(LONG, { mode: 1 }).grid, { size: 1024, corners, chroma420: true })
    );
    expect(three.formatLabel).toMatch(/^v4 · 16 colours · /);
    const two = decodeAnyImage(
      cameraShot(encodeV4(LONG, { mode: 1, finders: 2 }).grid, {
        size: 1024,
        corners,
        chroma420: true,
      })
    );
    expect(two.text).toBe(LONG);
    expect(two.formatLabel).toMatch(/^v4 · 16 colours · 2 finders · /);
  });
});
