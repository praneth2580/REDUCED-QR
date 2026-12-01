import { describe, expect, it } from 'vitest';
import { CONDITIONS, renderCode, shoot } from './cameraSim';
import { variantById, variantsFor } from './variants';

describe('camera simulator', () => {
  const source = renderCode(variantsFor(0)[0].encode('Hello').grid, 2, 300);

  it('is deterministic for a seed and sized to the frame', () => {
    const a = shoot(source, CONDITIONS[2].conditions, 320, 7);
    const b = shoot(source, CONDITIONS[2].conditions, 320, 7);
    expect(a.width).toBe(320);
    expect(a.data.every((value, i) => value === b.data[i])).toBe(true);
  });
});

describe('workbench variants', () => {
  const text = 'https://example.com/products/12345?ref=qr';

  it('offers v3 plus every v4 palette with three and two finders', () => {
    expect(variantsFor(0).map((v) => v.id)).toEqual([
      'v3',
      'v4-8-3f-p0',
      'v4-8-2f-p0',
      'v4-16-3f-p0',
      'v4-16-2f-p0',
      'v4-64-3f-p0',
      'v4-64-2f-p0',
    ]);
    expect(variantById('v4-16-2f-p2').label).toBe('v4 · 16 colours · 2 finders');
  });

  it.each(variantsFor(0).map((v) => [v.label, v] as const))(
    '%s encodes, decodes from a clean photo, and scores 0% cell errors',
    (_, variant) => {
      const encoded = variant.encode(text);
      expect(variant.decodeGrid(encoded.grid)).toBe(text);
      const frame = shoot(renderCode(encoded.grid), CONDITIONS[0].conditions, 640);
      const result = variant.decodeImage(frame, encoded);
      expect(result.ok).toBe(true);
      expect(result.text).toBe(text);
      expect(result.cellErrorRate).toBe(0);
    }
  );
});
