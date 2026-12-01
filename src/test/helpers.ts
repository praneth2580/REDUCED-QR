import { hexToRgb } from '../encoders/utils';
import { layoutFor } from '../encoders/rqr/layout';

export type Image = { width: number; height: number; data: Uint8ClampedArray };

/** Small deterministic PRNG (mulberry32) so damage/noise tests are reproducible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Renders a grid as an RGBA image with a white quiet zone, like the on-screen canvas. */
export function renderGrid(grid: string[][], cell = 8, margin = 40): Image {
  const n = grid.length;
  const size = n * cell + 2 * margin;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const { r, g, b } = hexToRgb(grid[row][col]);
      for (let i = 0; i < cell; i++) {
        for (let j = 0; j < cell; j++) {
          const o = ((margin + row * cell + i) * size + margin + col * cell + j) * 4;
          data[o] = r;
          data[o + 1] = g;
          data[o + 2] = b;
        }
      }
    }
  }
  return { width: size, height: size, data };
}

export function mapPixels(image: Image, fn: (rgb: [number, number, number]) => [number, number, number]): Image {
  const data = new Uint8ClampedArray(image.data.length);
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = fn([image.data[i], image.data[i + 1], image.data[i + 2]]);
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return { ...image, data };
}

export function rotate90(image: Image): Image {
  const { width: w, height: h } = image;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const from = (y * w + x) * 4;
      const to = (x * h + (h - 1 - y)) * 4;
      for (let k = 0; k < 4; k++) data[to + k] = image.data[from + k];
    }
  }
  return { width: h, height: w, data };
}

export function boxBlur(image: Image, radius: number): Image {
  const { width: w, height: h } = image;
  const data = new Uint8ClampedArray(image.data.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let k = 0; k < 3; k++) {
        let sum = 0;
        let count = 0;
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            sum += image.data[(yy * w + xx) * 4 + k];
            count++;
          }
        }
        data[(y * w + x) * 4 + k] = sum / count;
      }
      data[(y * w + x) * 4 + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

/** Paints `fraction` of the data cells with a random wrong colour. */
export function damageCells(grid: string[][], fraction: number, random: () => number): string[][] {
  const n = grid.length;
  const cells: Array<[number, number]> = [];
  for (const index of layoutFor(n).dataCells) cells.push([Math.floor(index / n), index % n]);
  const out = grid.map((row) => [...row]);
  const count = Math.round(cells.length * fraction);
  for (let i = 0; i < count; i++) {
    const pick = Math.floor(random() * cells.length);
    const [r, c] = cells.splice(pick, 1)[0];
    const hex = Math.floor(random() * 0xffffff).toString(16).padStart(6, '0');
    out[r][c] = `#${hex}`;
  }
  return out;
}

/** Wipes a solid square of cells (a smudge / sticker over part of the code). */
export function damageBlock(grid: string[][], top: number, left: number, size: number): string[][] {
  const out = grid.map((row) => [...row]);
  for (let r = top; r < top + size; r++) for (let c = left; c < left + size; c++) out[r][c] = '#000000';
  return out;
}

function solve(matrix: number[][], rhs: number[]): number[] {
  const m = matrix.map((row, i) => [...row, rhs[i]]);
  const n = rhs.length;
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[pivot][c])) pivot = r;
    [m[c], m[pivot]] = [m[pivot], m[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let j = c; j <= n; j++) m[r][j] -= f * m[c][j];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

export type CameraShotOptions = {
  size?: number;
  /** Outer corners of the code in the photo: top-left, top-right, bottom-left, bottom-right. */
  corners?: Array<[number, number]>;
  /** Per-channel gain for the light colour (warm indoor bulb by default). */
  light?: [number, number, number];
  /** Paper margin around the code, as a fraction of the code size. */
  paper?: number;
  noise?: number;
  seed?: number;
  /** Coloured squares scattered on the desk, to tempt the marker finder. */
  clutter?: boolean;
  /** Halve colour resolution like camera video (4:2:0), which smears colour across cell edges. */
  chroma420?: boolean;
  /** Phone-camera processing: gamma, contrast and saturation boost (1 = unchanged). */
  tone?: { gamma?: number; contrast?: number; saturation?: number };
  /** Exposure gain; above 1 clips bright colours like an overexposed screen. */
  exposure?: number;
  /** Additive light hotspot (glare) at a point, with a radius in pixels and strength 0..1. */
  glare?: { x: number; y: number; radius: number; strength: number };
  /** Lens barrel distortion strength (0.03 = 3% at the frame corners). */
  barrel?: number;
};

/**
 * A synthetic phone photo of a printed code: perspective tilt, a paper margin on a dark
 * desk, warm light with vignetting, and sensor noise. Mirrors what the live scanner sees.
 */
export function cameraShot(grid: string[][], options: CameraShotOptions = {}): Image {
  const size = options.size ?? 640;
  const corners = options.corners ?? [[170, 130], [505, 150], [145, 490], [500, 495]];
  const [lr, lg, lb] = options.light ?? [0.92, 0.8, 0.66];
  const paper = options.paper ?? 0.12;
  const noise = options.noise ?? 18;
  const random = rng(options.seed ?? 7);
  const n = grid.length;

  // Homography from photo pixel to code unit square.
  const unit = [[0, 0], [1, 0], [0, 1], [1, 1]];
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = corners[i];
    const [u, v] = unit[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const H = [...solve(A, b), 1];

  const clutter = options.clutter
    ? [
        { x: 30, y: 40, s: 50, c: [220, 20, 20] },
        { x: 560, y: 560, s: 50, c: [20, 20, 220] },
        { x: 40, y: 560, s: 45, c: [20, 200, 30] },
        { x: 570, y: 40, s: 40, c: [230, 200, 20] },
      ]
    : [];

  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sx = x;
      let sy = y;
      if (options.barrel) {
        const half = size / 2;
        const dx = (x - half) / half;
        const dy = (y - half) / half;
        const f = 1 + options.barrel * (dx * dx + dy * dy);
        sx = half + dx * f * half;
        sy = half + dy * f * half;
      }
      const w = H[6] * sx + H[7] * sy + 1;
      const u = (H[0] * sx + H[1] * sy + H[2]) / w;
      const v = (H[3] * sx + H[4] * sy + H[5]) / w;
      let c: number[];
      if (u >= 0 && u < 1 && v >= 0 && v < 1) {
        const { r, g, b: bl } = hexToRgb(grid[Math.floor(v * n)][Math.floor(u * n)]);
        c = [r, g, bl];
      } else if (u > -paper && u < 1 + paper && v > -paper && v < 1 + paper) {
        c = [245, 245, 240];
      } else {
        const g = 90 + 20 * Math.sin(x / 37) * Math.cos(y / 53);
        c = [g * 1.05, g * 0.9, g * 0.75];
        for (const item of clutter) {
          if (x >= item.x && x < item.x + item.s && y >= item.y && y < item.y + item.s) c = item.c;
        }
      }
      const vignette = 1 - 0.25 * (((x - size / 2) / (size / 2)) ** 2 + ((y - size / 2) / (size / 2)) ** 2);
      const exposure = options.exposure ?? 1;
      let light = [
        (c[0] * lr * vignette + 8) * exposure,
        (c[1] * lg * vignette + 8) * exposure,
        (c[2] * lb * vignette + 10) * exposure,
      ].map((v) => v / 255);
      if (options.glare) {
        const { x: gx, y: gy, radius, strength } = options.glare;
        const boost = strength * Math.exp(-(((x - gx) ** 2 + (y - gy) ** 2) / radius ** 2));
        light = light.map((v) => v + boost);
      }
      if (options.tone) {
        const { gamma = 1, contrast = 1, saturation = 1 } = options.tone;
        light = light.map((v) => 0.5 + (Math.pow(Math.max(0, v), 1 / gamma) - 0.5) * contrast);
        const luma = 0.299 * light[0] + 0.587 * light[1] + 0.114 * light[2];
        light = light.map((v) => luma + (v - luma) * saturation);
      }
      const o = (y * size + x) * 4;
      for (let k = 0; k < 3; k++) data[o + k] = light[k] * 255 + (random() - 0.5) * noise;
      data[o + 3] = 255;
    }
  }
  if (options.chroma420) subsampleChroma(data, size);
  return { width: size, height: size, data };
}

/** Keeps per-pixel brightness but averages colour over 2×2 blocks, as YUV 4:2:0 video does. */
function subsampleChroma(data: Uint8ClampedArray, size: number) {
  for (let y = 0; y < size; y += 2) {
    for (let x = 0; x < size; x += 2) {
      const block = [0, 1].flatMap((dy) => [0, 1].map((dx) => ((y + dy) * size + x + dx) * 4));
      let u = 0;
      let v = 0;
      for (const o of block) {
        u += -0.169 * data[o] - 0.331 * data[o + 1] + 0.5 * data[o + 2];
        v += 0.5 * data[o] - 0.419 * data[o + 1] - 0.081 * data[o + 2];
      }
      u /= 4;
      v /= 4;
      for (const o of block) {
        const luma = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
        data[o] = luma + 1.402 * v;
        data[o + 1] = luma - 0.344 * u - 0.714 * v;
        data[o + 2] = luma + 1.772 * u;
      }
    }
  }
}
