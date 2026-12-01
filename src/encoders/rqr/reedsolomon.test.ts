import { describe, expect, it } from 'vitest';
import { ReedSolomonError, rsDecode, rsEncode } from './reedsolomon';
import { rng } from '../../test/helpers';

function corrupt(block: number[], count: number, random: () => number): number[] {
  const out = [...block];
  const positions = new Set<number>();
  while (positions.size < count) positions.add(Math.floor(random() * out.length));
  for (const p of positions) out[p] ^= 1 + Math.floor(random() * 255);
  return out;
}

describe('reed-solomon', () => {
  it('passes clean blocks through untouched', () => {
    const data = Uint8Array.from([1, 2, 3, 250, 0, 7]);
    const block = [...data, ...rsEncode(data, 10)];
    expect(rsDecode(block, 10)).toEqual({ data, corrected: 0 });
  });

  it('repairs up to nsym/2 errors at random positions', () => {
    const random = rng(7);
    for (let t = 0; t < 500; t++) {
      const k = 1 + Math.floor(random() * 200);
      const nsym = 2 + Math.floor(random() * Math.min(120, 254 - k));
      const data = Uint8Array.from({ length: k }, () => Math.floor(random() * 256));
      const errors = Math.floor(random() * (Math.floor(nsym / 2) + 1));
      const block = corrupt([...data, ...rsEncode(data, nsym)], errors, random);
      const result = rsDecode(block, nsym);
      expect(result.data).toEqual(data);
      expect(result.corrected).toBe(errors);
    }
  });

  it('rejects blocks with more errors than it can fix (almost always)', () => {
    const random = rng(11);
    let rejected = 0;
    const trials = 300;
    for (let t = 0; t < trials; t++) {
      const data = Uint8Array.from({ length: 40 }, () => Math.floor(random() * 256));
      const block = corrupt([...data, ...rsEncode(data, 20)], 11 + Math.floor(random() * 10), random);
      try {
        rsDecode(block, 20);
      } catch (error) {
        expect(error).toBeInstanceOf(ReedSolomonError);
        rejected++;
      }
    }
    // A miscorrection is possible in theory; the RQR layer re-checks every result.
    expect(rejected / trials).toBeGreaterThan(0.97);
  });

  it('refuses blocks longer than 255 bytes', () => {
    expect(() => rsEncode(new Uint8Array(250), 10)).toThrow(ReedSolomonError);
  });
});
