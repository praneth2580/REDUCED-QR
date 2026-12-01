import type { PaletteBlockShape } from '../layout';

/**
 * v4 palette modes (stored in the format information's palette field).
 *
 * Every palette is a grid of per-channel levels: index = (r * levelsG + g) * levelsB + b,
 * so colours are always made of a few evenly spaced levels per channel.
 *   mode 0 — 8 colours:  2 levels per channel (identical to v3), 3 bits per cell
 *   mode 1 — 16 colours: 2 red × 4 green × 2 blue (cameras resolve green best), 4 bits
 *   mode 2 — 64 colours: 4 levels per channel, 6 bits
 */
export type RGB = [number, number, number];

export type PaletteSpec = {
  mode: number;
  name: string;
  levels: [number, number, number];
  bits: number;
  colours: RGB[];
  /** Shape of each corner reference block. */
  block: PaletteBlockShape;
  /** Palette index shown in each reference-block cell, in block order. */
  calibration: number[];
};

const levelValues = (count: number) =>
  Array.from({ length: count }, (_, i) => Math.round((255 * i) / (count - 1)));

export function paletteIndex(
  levels: [number, number, number],
  r: number,
  g: number,
  b: number
): number {
  return (r * levels[1] + g) * levels[2] + b;
}

export function levelsOf(
  levels: [number, number, number],
  index: number
): [number, number, number] {
  const b = index % levels[2];
  const g = Math.floor(index / levels[2]) % levels[1];
  const r = Math.floor(index / (levels[1] * levels[2]));
  return [r, g, b];
}

function makeSpec(
  mode: number,
  name: string,
  levels: [number, number, number],
  block: PaletteBlockShape,
  calibration?: number[]
): PaletteSpec {
  const count = levels[0] * levels[1] * levels[2];
  const values = levels.map(levelValues);
  const colours = Array.from({ length: count }, (_, i) => {
    const [r, g, b] = levelsOf(levels, i);
    return [values[0][r], values[1][g], values[2][b]] as RGB;
  });
  return {
    mode,
    name,
    levels,
    bits: Math.log2(count),
    colours,
    block,
    calibration: calibration ?? colours.map((_, i) => i),
  };
}

const L64: [number, number, number] = [4, 4, 4];
const at64 = (r: number, g: number, b: number) => paletteIndex(L64, r, g, b);

export const PALETTES: PaletteSpec[] = [
  makeSpec(0, '8 colours', [2, 2, 2], { rows: 2, cols: 4 }),
  makeSpec(1, '16 colours', [2, 4, 2], { rows: 4, cols: 4 }),
  // 64 references would not fit near each corner, so the block holds 16 calibration
  // colours (black, white, two greys, each channel alone at levels 1-3, and three
  // two-channel mixes). The other 48 are predicted from these, then refined on the data.
  makeSpec(2, '64 colours', L64, { rows: 4, cols: 4 }, [
    at64(0, 0, 0),
    at64(3, 3, 3),
    at64(1, 1, 1),
    at64(2, 2, 2),
    at64(1, 0, 0),
    at64(2, 0, 0),
    at64(3, 0, 0),
    at64(0, 1, 0),
    at64(0, 2, 0),
    at64(0, 3, 0),
    at64(0, 0, 1),
    at64(0, 0, 2),
    at64(0, 0, 3),
    at64(3, 3, 0),
    at64(0, 3, 3),
    at64(3, 0, 3),
  ]),
];

export function paletteFor(mode: number): PaletteSpec {
  const spec = PALETTES.find((p) => p.mode === mode);
  if (!spec) throw new Error(`Unsupported palette mode ${mode}.`);
  return spec;
}

const toLinear = (v: number) => Math.pow(Math.max(0, v) / 255, 2.2);
const toSrgb = (v: number) => 255 * Math.pow(Math.max(0, Math.min(1, v)), 1 / 2.2);

/**
 * Expected photo colour of every palette entry, from the measured reference cells of one
 * corner block. Entries shown in the block use their measurement; others are predicted by
 * adding each channel's contribution (measured on the single-channel cells) in linear light.
 */
export function expectedColours(spec: PaletteSpec, measured: RGB[]): RGB[] {
  const byIndex = new Map<number, RGB>();
  spec.calibration.forEach((index, i) => byIndex.set(index, measured[i]));
  if (byIndex.size === spec.colours.length)
    return spec.colours.map((_, i) => byIndex.get(i) as RGB);

  const black = (byIndex.get(0) ?? [0, 0, 0]).map(toLinear);
  const single = (channel: number, level: number) => {
    const levels: [number, number, number] = [0, 0, 0];
    levels[channel] = level;
    return byIndex.get(paletteIndex(spec.levels, ...levels));
  };
  return spec.colours.map((_, index) => {
    const direct = byIndex.get(index);
    if (direct) return direct;
    const levels = levelsOf(spec.levels, index);
    const linear = black.slice();
    levels.forEach((level, channel) => {
      if (!level) return;
      const ref = single(channel, level);
      if (!ref) return;
      for (let c = 0; c < 3; c++) linear[c] += toLinear(ref[c]) - black[c];
    });
    return linear.map(toSrgb) as RGB;
  });
}
