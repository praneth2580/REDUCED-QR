/**
 * Payload encoding for RQR v3: text → bytes, choosing whichever of three modes is smallest.
 *
 *   0  raw      UTF-8 bytes as-is. Best for short or high-entropy text.
 *   1  static   Huffman with a built-in model of typical text and URLs. No table is
 *               stored, so even a 5-character message can shrink.
 *   2  adaptive canonical Huffman fitted to this message. Only code lengths are stored
 *               (12 bits per distinct byte), so it pays off for longer text.
 *
 * Layout: [mode byte][body]. For Huffman modes the body starts with the byte count as a
 * varint so the decoder knows where the padding bits begin. The total length is known
 * from the error-correction layer, so raw mode needs no length field at all.
 *
 * Huffman works on UTF-8 bytes, not characters, so any Unicode (emoji included) works
 * without special cases.
 */

export const PayloadMode = {
  Raw: 0,
  Static: 1,
  Adaptive: 2,
} as const;
export type PayloadMode = (typeof PayloadMode)[keyof typeof PayloadMode];

export const PAYLOAD_MODE_NAMES = ['plain', 'compressed (built-in model)', 'compressed (own table)'] as const;

const MAX_CODE_LENGTH = 15;

// ---------- bit I/O ----------

export class BitWriter {
  private bytes: number[] = [];
  private current = 0;
  private used = 0;

  write(value: number, width: number) {
    for (let bit = width - 1; bit >= 0; bit--) {
      this.current = (this.current << 1) | ((value >>> bit) & 1);
      if (++this.used === 8) {
        this.bytes.push(this.current);
        this.current = 0;
        this.used = 0;
      }
    }
  }

  finish(): Uint8Array {
    if (this.used) this.bytes.push(this.current << (8 - this.used));
    return Uint8Array.from(this.bytes);
  }
}

export class BitReader {
  private position = 0;
  private readonly data: Uint8Array;

  constructor(data: Uint8Array) {
    this.data = data;
  }

  read(width: number): number {
    let value = 0;
    for (let i = 0; i < width; i++) {
      const byte = this.data[this.position >> 3];
      if (byte === undefined) throw new Error('RQR payload ended early.');
      value = (value << 1) | ((byte >> (7 - (this.position & 7))) & 1);
      this.position++;
    }
    return value;
  }
}

export function writeVarint(out: number[], value: number) {
  while (value >= 0x80) {
    out.push((value & 0x7f) | 0x80);
    value = Math.floor(value / 128);
  }
  out.push(value);
}

export function readVarint(data: Uint8Array, start: number): { value: number; next: number } {
  let value = 0;
  let scale = 1;
  for (let i = start; i < data.length && i < start + 5; i++) {
    value += (data[i] & 0x7f) * scale;
    if (!(data[i] & 0x80)) return { value, next: i + 1 };
    scale *= 128;
  }
  throw new Error('Bad length in RQR payload.');
}

// ---------- Huffman (canonical, length-limited) ----------

/** Code length per byte value (0 = unused), at most MAX_CODE_LENGTH. */
export function codeLengths(frequencies: number[]): number[] {
  let freq = frequencies.slice();
  for (;;) {
    const lengths = new Array<number>(256).fill(0);
    const used = freq.map((f, symbol) => ({ f, symbol })).filter((x) => x.f > 0);
    if (used.length === 1) {
      lengths[used[0].symbol] = 1;
      return lengths;
    }
    type Node = { f: number; symbols: number[] };
    const nodes: Node[] = used.map((x) => ({ f: x.f, symbols: [x.symbol] }));
    while (nodes.length > 1) {
      nodes.sort((a, b) => a.f - b.f || a.symbols[0] - b.symbols[0]);
      const a = nodes.shift() as Node;
      const b = nodes.shift() as Node;
      for (const symbol of [...a.symbols, ...b.symbols]) lengths[symbol]++;
      nodes.push({ f: a.f + b.f, symbols: [...a.symbols, ...b.symbols] });
    }
    if (Math.max(...lengths) <= MAX_CODE_LENGTH) return lengths;
    // Too deep: flatten the distribution and rebuild (keeps every used symbol present).
    freq = freq.map((f) => (f > 0 ? Math.max(1, f >> 1) : 0));
  }
}

export type Canonical = { codes: number[]; lengths: number[] };

export function canonicalCodes(lengths: number[]): Canonical {
  const codes = new Array<number>(256).fill(0);
  const order = lengths
    .map((length, symbol) => ({ length, symbol }))
    .filter((x) => x.length > 0)
    .sort((a, b) => a.length - b.length || a.symbol - b.symbol);
  let code = 0;
  let previous = order.length ? order[0].length : 0;
  for (const { length, symbol } of order) {
    code <<= length - previous;
    codes[symbol] = code;
    code++;
    previous = length;
  }
  return { codes, lengths };
}

/** Lookup by (length, code) → symbol for decoding. */
function decodingTable({ codes, lengths }: Canonical): Map<number, number> {
  const table = new Map<number, number>();
  lengths.forEach((length, symbol) => {
    if (length) table.set((length << 16) | codes[symbol], symbol);
  });
  return table;
}

export function huffmanBits(bytes: Uint8Array, canonical: Canonical, writer: BitWriter) {
  for (const byte of bytes) {
    if (!canonical.lengths[byte]) throw new Error('Byte missing from Huffman model.');
    writer.write(canonical.codes[byte], canonical.lengths[byte]);
  }
}

export function huffmanDecode(reader: BitReader, count: number, canonical: Canonical): Uint8Array {
  const table = decodingTable(canonical);
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    let code = 0;
    let length = 0;
    for (;;) {
      code = (code << 1) | reader.read(1);
      length++;
      const symbol = table.get((length << 16) | code);
      if (symbol !== undefined) {
        out[i] = symbol;
        break;
      }
      if (length > MAX_CODE_LENGTH) throw new Error('Invalid Huffman code in RQR payload.');
    }
  }
  return out;
}

// ---------- built-in model ----------

/**
 * Rough byte frequencies for what people put in codes: English text, URLs, Wi-Fi strings,
 * numbers. Every byte gets a code (rare ones are long), so any input can use this mode.
 */
/** Byte frequencies behind the built-in model (exported so v4 can extend it). */
export function staticFrequencies(): number[] {
  const freq = new Array<number>(256).fill(1);
  const weights: Record<string, number> = {
    ' ': 1800, e: 1100, t: 800, a: 750, o: 700, i: 680, n: 670, s: 620, r: 600, h: 450, l: 400,
    d: 380, c: 300, u: 280, m: 250, p: 220, f: 210, g: 190, w: 180, y: 180, b: 140, '.': 200,
    v: 100, k: 80, ',': 120, '/': 160, ':': 70, '-': 70, '_': 30, '?': 40, '=': 50, '&': 30,
    '%': 20, x: 30, j: 15, q: 12, z: 10, '\n': 60, "'": 30, '"': 20, '!': 25, '(': 15, ')': 15,
    ';': 25, '@': 15, '#': 10, '+': 15, '*': 8,
  };
  for (const [ch, w] of Object.entries(weights)) freq[ch.charCodeAt(0)] += w;
  for (let d = 0; d <= 9; d++) freq[48 + d] += 120;
  for (let c = 65; c <= 90; c++) freq[c] += Math.max(8, Math.round(freq[c + 32] / 8));
  return freq;
}

const STATIC_MODEL: Canonical = canonicalCodes(codeLengths(staticFrequencies()));

// ---------- public API ----------

export type EncodedPayload = { bytes: Uint8Array; mode: PayloadMode };

function encodeRaw(utf8: Uint8Array): Uint8Array {
  const out = new Uint8Array(utf8.length + 1);
  out[0] = PayloadMode.Raw;
  out.set(utf8, 1);
  return out;
}

function encodeStatic(utf8: Uint8Array): Uint8Array {
  const head: number[] = [PayloadMode.Static];
  writeVarint(head, utf8.length);
  const writer = new BitWriter();
  huffmanBits(utf8, STATIC_MODEL, writer);
  return concat(Uint8Array.from(head), writer.finish());
}

function encodeAdaptive(utf8: Uint8Array): Uint8Array {
  const freq = new Array<number>(256).fill(0);
  for (const byte of utf8) freq[byte]++;
  const canonical = canonicalCodes(codeLengths(freq));
  const head: number[] = [PayloadMode.Adaptive];
  writeVarint(head, utf8.length);
  const writer = new BitWriter();
  const symbols = canonical.lengths.map((length, symbol) => ({ length, symbol })).filter((x) => x.length);
  writer.write(symbols.length - 1, 8);
  for (const { symbol, length } of symbols) {
    writer.write(symbol, 8);
    writer.write(length, 4);
  }
  huffmanBits(utf8, canonical, writer);
  return concat(Uint8Array.from(head), writer.finish());
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/** Encodes text in whichever mode gives the fewest bytes. */
export function encodePayload(text: string): EncodedPayload {
  const utf8 = new TextEncoder().encode(text);
  const options: EncodedPayload[] = [{ bytes: encodeRaw(utf8), mode: PayloadMode.Raw }];
  if (utf8.length) {
    options.push({ bytes: encodeStatic(utf8), mode: PayloadMode.Static });
    options.push({ bytes: encodeAdaptive(utf8), mode: PayloadMode.Adaptive });
  }
  return options.reduce((best, option) => (option.bytes.length < best.bytes.length ? option : best));
}

export function decodePayload(bytes: Uint8Array): { text: string; mode: PayloadMode } {
  if (!bytes.length) throw new Error('RQR payload is empty.');
  const mode = bytes[0] as PayloadMode;
  let utf8: Uint8Array;
  if (mode === PayloadMode.Raw) {
    utf8 = bytes.subarray(1);
  } else if (mode === PayloadMode.Static || mode === PayloadMode.Adaptive) {
    const { value: count, next } = readVarint(bytes, 1);
    const reader = new BitReader(bytes.subarray(next));
    let canonical = STATIC_MODEL;
    if (mode === PayloadMode.Adaptive) {
      const lengths = new Array<number>(256).fill(0);
      const symbols = reader.read(8) + 1;
      for (let i = 0; i < symbols; i++) {
        const symbol = reader.read(8);
        lengths[symbol] = reader.read(4);
      }
      canonical = canonicalCodes(lengths);
    }
    utf8 = huffmanDecode(reader, count, canonical);
  } else {
    throw new Error(`Unknown RQR payload mode ${mode}.`);
  }
  // fatal: corrupted bytes that slipped past error correction must not become mojibake.
  const text = new TextDecoder('utf-8', { fatal: true }).decode(utf8);
  return { text, mode };
}
