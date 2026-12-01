import { describe, expect, it } from 'vitest';
import { PayloadMode, decodePayload, encodePayload } from './payload';
import { rng } from '../../test/helpers';

describe('RQR payload modes', () => {
  it.each([
    ['tiny text stays plain', 'Hello', PayloadMode.Raw],
    ['URLs use the built-in model', 'https://example.com/products/12345?ref=qr', PayloadMode.Static],
    ['Wi-Fi strings use the built-in model', 'WIFI:T:WPA;S:MyHomeNetwork;P:correct-horse-battery;;', PayloadMode.Static],
  ])('%s', (_, text, mode) => {
    const encoded = encodePayload(text);
    expect(encoded.mode).toBe(mode);
    expect(decodePayload(encoded.bytes).text).toBe(text);
  });

  it('never stores more than plain UTF-8 plus one mode byte', () => {
    const random = rng(3);
    for (let t = 0; t < 200; t++) {
      const text = Array.from({ length: 1 + Math.floor(random() * 300) }, () => String.fromCharCode(32 + Math.floor(random() * 95))).join('');
      const encoded = encodePayload(text);
      expect(encoded.bytes.length).toBeLessThanOrEqual(new TextEncoder().encode(text).length + 1);
      expect(decodePayload(encoded.bytes).text).toBe(text);
    }
  });

  it('compresses English text well below its UTF-8 size', () => {
    const text = 'The quick brown fox jumps over the lazy dog. '.repeat(10);
    expect(encodePayload(text).bytes.length).toBeLessThan(new TextEncoder().encode(text).length * 0.7);
  });

  it('round-trips any Unicode (emoji, Devanagari, control characters)', () => {
    for (const text of ['hi 😀 🎉', 'नमस्ते दुनिया', 'line1\nline2\ttab', '\u0000ÿ€']) {
      expect(decodePayload(encodePayload(text).bytes).text).toBe(text);
    }
  });

  it('uses its own Huffman table for long text with an unusual alphabet', () => {
    const text = 'ζξψω'.repeat(200);
    const encoded = encodePayload(text);
    expect(encoded.mode).toBe(PayloadMode.Adaptive);
    expect(decodePayload(encoded.bytes).text).toBe(text);
  });

  it('rejects corrupted bytes instead of returning garbage text', () => {
    const bytes = encodePayload('héllo wörld').bytes.slice();
    bytes[bytes.length - 1] ^= 0xc0;
    expect(() => decodePayload(bytes)).toThrow();
  });
});
