/**
 * Format information: the few facts a decoder needs before it can read anything else,
 * stored in black/white cells next to the finder patterns (twice, like QR).
 *
 * 7 data bits (grid size index, palette mode) are protected by a BCH(15,7) code, which
 * has minimum distance 5. Both copies are decoded together by maximum likelihood over
 * all 128 valid codewords, so up to 4 wrong cells out of 30 are still read correctly.
 */

export const FORMAT_BITS = 15;
const DATA_BITS = 7;
/** g(x) = x^8 + x^7 + x^6 + x^4 + 1, the BCH(15,7) generator. */
const GENERATOR = 0b111010001;
/** XOR mask so that no valid format word is all-light or all-dark. */
const MASK = 0b101010000010010;

export type FormatInfo = {
  /** Index into the supported grid sizes (0..31). */
  sizeIndex: number;
  /** Colour palette mode; 0 = 8 colours (3 bits per cell). */
  paletteMode: number;
};

function bchRemainder(value: number): number {
  let remainder = value << (FORMAT_BITS - DATA_BITS);
  for (let bit = FORMAT_BITS - 1; bit >= FORMAT_BITS - DATA_BITS; bit--) {
    if (remainder & (1 << bit)) remainder ^= GENERATOR << (bit - (FORMAT_BITS - DATA_BITS));
  }
  return remainder;
}

function pack({ sizeIndex, paletteMode }: FormatInfo): number {
  if (!Number.isInteger(sizeIndex) || sizeIndex < 0 || sizeIndex > 31) {
    throw new Error(`Grid size index ${sizeIndex} does not fit the format field.`);
  }
  if (!Number.isInteger(paletteMode) || paletteMode < 0 || paletteMode > 3) {
    throw new Error(`Palette mode ${paletteMode} does not fit the format field.`);
  }
  return (sizeIndex << 2) | paletteMode;
}

/** The 15 format bits (most significant first) for this format information. */
export function encodeFormatBits(info: FormatInfo): number[] {
  const data = pack(info);
  const word = ((data << (FORMAT_BITS - DATA_BITS)) | bchRemainder(data)) ^ MASK;
  return Array.from({ length: FORMAT_BITS }, (_, i) => (word >> (FORMAT_BITS - 1 - i)) & 1);
}

const CODEBOOK: Array<{ info: FormatInfo; bits: number[] }> = Array.from({ length: 1 << DATA_BITS }, (_, data) => {
  const info = { sizeIndex: data >> 2, paletteMode: data & 3 };
  return { info, bits: encodeFormatBits(info) };
});

export type FormatRead = { info: FormatInfo; errors: number };

/**
 * Decodes one or more read copies (each 15 bits; null entries are unreadable cells) to the
 * nearest valid format word. Returns null when even the best match is too far off.
 */
export function decodeFormatBits(copies: Array<Array<number | null>>, maxErrors = 2 * copies.length): FormatRead | null {
  let best: FormatRead | null = null;
  for (const { info, bits } of CODEBOOK) {
    let errors = 0;
    for (const copy of copies) {
      for (let i = 0; i < FORMAT_BITS; i++) {
        if (copy[i] !== null && copy[i] !== bits[i]) errors++;
      }
    }
    if (!best || errors < best.errors) best = { info, errors };
  }
  return best && best.errors <= maxErrors ? best : null;
}

/** Smallest Hamming distance between two valid format words (exported for tests). */
export function formatMinimumDistance(): number {
  let min = FORMAT_BITS;
  for (let a = 0; a < CODEBOOK.length; a++) {
    for (let b = a + 1; b < CODEBOOK.length; b++) {
      let d = 0;
      for (let i = 0; i < FORMAT_BITS; i++) if (CODEBOOK[a].bits[i] !== CODEBOOK[b].bits[i]) d++;
      min = Math.min(min, d);
    }
  }
  return min;
}

/**
 * Soft-decision decoding. Each reading is a confidence in [-1, 1] that the cell is dark
 * (1 = certainly dark, -1 = certainly light, 0 = right at the threshold; null = unread).
 * A codeword's cost is the total confidence it has to overrule, so a blurred cell that is
 * barely on the wrong side costs little while a clear contradiction costs a full bit.
 * This recovers format words that hard decisions (dark/light) would reject.
 */
export function decodeFormatSoft(copies: Array<Array<number | null>>, maxCost = 2 * copies.length): FormatRead | null {
  let best: { info: FormatInfo; cost: number; errors: number } | null = null;
  for (const { info, bits } of CODEBOOK) {
    let cost = 0;
    let errors = 0;
    for (const copy of copies) {
      for (let i = 0; i < FORMAT_BITS; i++) {
        const confidence = copy[i];
        if (confidence === null) continue;
        const expected = bits[i] ? 1 : -1;
        if (confidence * expected < 0) {
          cost += Math.abs(confidence);
          errors++;
        }
      }
    }
    if (!best || cost < best.cost) best = { info, cost, errors };
  }
  return best && best.cost <= maxCost ? { info: best.info, errors: best.errors } : null;
}
