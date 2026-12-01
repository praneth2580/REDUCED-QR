import { it } from 'vitest';
import { writeFileSync } from 'fs';
import { CONDITIONS, renderCode, shoot } from './src/dev/cameraSim';
import { variantsFor } from './src/dev/variants';

it('lab', () => {
  const texts = {
    link: 'https://example.com/p/12345',
    text: 'Order #48213 — 2× flat white, 1× almond croissant. Pickup 08:45 at the Market St counter. Thanks for visiting, see you tomorrow! '.repeat(2),
  };
  const out: unknown[] = [];
  for (const [tname, text] of Object.entries(texts)) {
    for (const variant of variantsFor(0)) {
      const encoded = variant.encode(text);
      const source = renderCode(encoded.grid);
      CONDITIONS.forEach((c, ci) => {
        for (const seed of [3 + ci, 101 + ci, 211 + ci]) {
          const result = variant.decodeImage(shoot(source, c.conditions, 640, seed), encoded);
          out.push({ t: tname, v: variant.id, size: encoded.gridSize, level: encoded.level, c: c.name, set: c.set, ok: result.ok && result.text === text, wrong: result.ok && result.text !== text, cer: result.cellErrorRate, ms: result.ms });
        }
      });
    }
  }
  writeFileSync(process.env.OUT!, JSON.stringify(out));
}, 3_600_000);
