import { describe, expect, it } from 'vitest';
import { CONDITIONS, renderCode, shoot } from './cameraSim';
import { VARIANTS } from './variants';

describe('camera simulator', () => {
  const source = renderCode(VARIANTS[0].encode('Hello').grid, 2, 300);

  it('is deterministic for a seed and sized to the frame', () => {
    const a = shoot(source, CONDITIONS[2].conditions, 320, 7);
    const b = shoot(source, CONDITIONS[2].conditions, 320, 7);
    expect(a.width).toBe(320);
    expect(a.data.every((value, i) => value === b.data[i])).toBe(true);
  });
});

describe('workbench variants', () => {
  const text = 'https://example.com/products/12345?ref=qr';

  it.each(VARIANTS.map((v) => [v.label, v] as const))(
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
