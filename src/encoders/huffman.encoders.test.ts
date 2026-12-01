import { describe, expect, it } from 'vitest';
import { compactCodes, decompactCodes, huffmanDecode, huffmanEncode } from './huffman.encoders';
import { rng } from '../test/helpers';

function roundTrip(text: string): string {
  const { encoded, freq } = huffmanEncode(text);
  // Decode with the table rebuilt from the compact header, exactly as the RQR decoder does.
  return huffmanDecode(encoded, decompactCodes(compactCodes(freq)), { strict: true });
}

describe('huffman (characters)', () => {
  it.each([
    ['plain ASCII', 'Hello, RQR world! 1234567890'],
    ['single repeated symbol', 'aaaaaaa'],
    ['single character', 'x'],
    ['accents', 'héllo café'],
    ['Devanagari', 'नमस्ते दुनिया'],
    ['emoji (astral plane)', 'hi 😀 🎉🎉 done'],
    ['whitespace and control chars', 'line1\nline2\ttab\r\n'],
    ['digits only (integer-like object keys)', '9081726354433221100'],
  ])('round-trips %s', (_, text) => {
    expect(roundTrip(text)).toBe(text);
  });

  it('round-trips random strings over mixed alphabets', () => {
    const random = rng(42);
    const alphabet = Array.from('abcdefghijklmnopqrstuvwxyz0123456789 .,!?éü€😀🚀\n');
    for (let t = 0; t < 300; t++) {
      const size = 1 + Math.floor(random() * 4 + random() * alphabet.length);
      const symbols = alphabet.slice(0, size);
      const length = 1 + Math.floor(random() * 200);
      const text = Array.from({ length }, () => symbols[Math.floor(random() * symbols.length)]).join('');
      expect(roundTrip(text)).toBe(text);
    }
  });
});
