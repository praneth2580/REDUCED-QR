/**
 * v4 payload: v3's three modes plus a dictionary mode. Common pieces of links, Wi-Fi and
 * contact strings become single "token" bytes, then the built-in Huffman model (extended
 * with the tokens) compresses the result. Tokens use the 13 byte values that never occur
 * in valid UTF-8, so they can't collide with real text.
 */
import {
  BitReader,
  BitWriter,
  PayloadMode,
  canonicalCodes,
  codeLengths,
  decodePayload,
  encodePayload,
  huffmanBits,
  huffmanDecode,
  readVarint,
  staticFrequencies,
  writeVarint,
} from '../payload';

export const PAYLOAD_DICTIONARY = 3;
export type PayloadModeV4 =
  | (typeof PayloadMode)[keyof typeof PayloadMode]
  | typeof PAYLOAD_DICTIONARY;

export const PAYLOAD_MODE_NAMES_V4 = [
  'plain',
  'compressed (built-in model)',
  'compressed (own table)',
  'compressed (dictionary)',
] as const;

const TOKEN_BYTES = [0xc0, 0xc1, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa, 0xfb, 0xfc, 0xfd, 0xfe, 0xff];

/** Entry i is written as TOKEN_BYTES[i]. Longest match wins, so prefixes can coexist. */
export const DICTIONARY = [
  'https://www.',
  'https://',
  'http://',
  '.com/',
  '.com',
  'www.',
  '.org/',
  '?utm_source=',
  'WIFI:T:WPA;S:',
  ';P:',
  'BEGIN:VCARD\nVERSION:3.0\n',
  '\nEND:VCARD',
  'mailto:',
];

const encoder = new TextEncoder();
const ENTRIES = DICTIONARY.map((entry, i) => ({
  bytes: encoder.encode(entry),
  token: TOKEN_BYTES[i],
}))
  // Longest first, so "https://www." beats "https://".
  .sort((a, b) => b.bytes.length - a.bytes.length);
const EXPANSION = new Map(DICTIONARY.map((entry, i) => [TOKEN_BYTES[i], encoder.encode(entry)]));

const MODEL = (() => {
  const freq = staticFrequencies();
  for (const token of TOKEN_BYTES) freq[token] += 150;
  return canonicalCodes(codeLengths(freq));
})();

function tokenize(utf8: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  outer: while (i < utf8.length) {
    for (const entry of ENTRIES) {
      if (entry.bytes.length > utf8.length - i) continue;
      let match = true;
      for (let k = 0; k < entry.bytes.length; k++) {
        if (utf8[i + k] !== entry.bytes[k]) {
          match = false;
          break;
        }
      }
      if (match) {
        out.push(entry.token);
        i += entry.bytes.length;
        continue outer;
      }
    }
    out.push(utf8[i++]);
  }
  return Uint8Array.from(out);
}

function expand(tokens: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (const byte of tokens) {
    const entry = EXPANSION.get(byte);
    if (entry) out.push(...entry);
    else out.push(byte);
  }
  return Uint8Array.from(out);
}

function encodeDictionary(utf8: Uint8Array): Uint8Array {
  const tokens = tokenize(utf8);
  const head: number[] = [PAYLOAD_DICTIONARY];
  writeVarint(head, tokens.length);
  const writer = new BitWriter();
  huffmanBits(tokens, MODEL, writer);
  const body = writer.finish();
  const out = new Uint8Array(head.length + body.length);
  out.set(head, 0);
  out.set(body, head.length);
  return out;
}

export type EncodedPayloadV4 = { bytes: Uint8Array; mode: PayloadModeV4 };

/** The smallest of v3's modes and the dictionary mode. */
export function encodePayloadV4(text: string): EncodedPayloadV4 {
  const best: EncodedPayloadV4 = encodePayload(text);
  if (!text) return best;
  const dictionary = encodeDictionary(encoder.encode(text));
  return dictionary.length < best.bytes.length
    ? { bytes: dictionary, mode: PAYLOAD_DICTIONARY }
    : best;
}

export function decodePayloadV4(bytes: Uint8Array): { text: string; mode: PayloadModeV4 } {
  if (bytes[0] !== PAYLOAD_DICTIONARY) return decodePayload(bytes);
  const { value: count, next } = readVarint(bytes, 1);
  const tokens = huffmanDecode(new BitReader(bytes.subarray(next)), count, MODEL);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(expand(tokens));
  return { text, mode: PAYLOAD_DICTIONARY };
}
