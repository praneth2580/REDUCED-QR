/**
 * Simulated camera: films an image of a code (shown on a screen or printed) under
 * adjustable conditions. Used by the dev workbench's camera lab to measure how formats
 * hold up before testing on real devices. Deterministic for a given seed.
 */
export type Pixels = { width: number; height: number; data: Uint8ClampedArray };

export type CameraConditions = {
  /** Code width as a fraction of the frame. */
  scale?: number;
  /** Keystone tilt (0 = facing the camera). */
  tilt?: number;
  /** Rotation in degrees. */
  rotate?: number;
  /** Background colour around the code. */
  background?: [number, number, number];
  /** Box blur radius in pixels at a 640px frame (scales with the frame). */
  blur?: number;
  gamma?: number;
  contrast?: number;
  saturation?: number;
  /** Per-channel white-balance gain. */
  whiteBalance?: [number, number, number];
  exposure?: number;
  /** Sensor noise amplitude (± value). */
  noise?: number;
  /** Video-style 4:2:0 chroma subsampling. */
  chroma420?: boolean;
  /** Moiré strength from filming a screen. */
  moire?: number;
  /** Glare hotspot strength and radius (px at 640). */
  glare?: number;
  glareRadius?: number;
  /** Lens barrel distortion (0.03 = 3% at the frame corners). */
  barrel?: number;
};

export type Condition = { name: string; set: 'standard' | 'hard'; conditions: CameraConditions };

const STD = (name: string, conditions: CameraConditions): Condition => ({
  name,
  set: 'standard',
  conditions,
});
const HARD = (name: string, conditions: CameraConditions): Condition => ({
  name,
  set: 'hard',
  conditions,
});

export const CONDITIONS: Condition[] = [
  STD('Clean, dark surroundings', {}),
  STD('Clean, white page around', { background: [235, 235, 235] }),
  STD('Phone camera look', { gamma: 1.15, contrast: 1.25, saturation: 1.3, chroma420: true }),
  STD('Slight defocus', { blur: 1, chroma420: true }),
  STD('Defocus', { blur: 2, chroma420: true }),
  STD('Heavy defocus', { blur: 3, chroma420: true }),
  STD('Small in frame (~5px cells)', { scale: 0.32, chroma420: true }),
  STD('Tilted 25%', { tilt: 0.25, chroma420: true }),
  STD('Rotated 15°', { rotate: 15, chroma420: true }),
  STD('Rotated 45°', { rotate: 45, scale: 0.5, chroma420: true }),
  STD('Overexposed screen', { exposure: 1.35, chroma420: true }),
  STD('Underexposed / dim', { exposure: 0.55, noise: 14, chroma420: true }),
  STD('Cool white balance', { whiteBalance: [0.85, 0.95, 1.1], chroma420: true }),
  STD('Warm room light', { whiteBalance: [1.1, 0.95, 0.75], chroma420: true }),
  STD('Moiré from a screen', { moire: 0.12, blur: 1, chroma420: true }),
  STD('Glare hotspot', { glare: 0.25, glareRadius: 80, chroma420: true }),
  STD('Extreme glare', { glare: 0.45, chroma420: true }),
  STD('Realistic combination', {
    gamma: 1.1,
    contrast: 1.2,
    saturation: 1.25,
    blur: 1,
    tilt: 0.12,
    rotate: 6,
    whiteBalance: [0.92, 1, 1.08],
    noise: 10,
    chroma420: true,
  }),
  STD('Realistic, smaller', {
    gamma: 1.1,
    contrast: 1.2,
    saturation: 1.25,
    blur: 1,
    tilt: 0.12,
    rotate: 6,
    whiteBalance: [0.92, 1, 1.08],
    noise: 10,
    chroma420: true,
    scale: 0.42,
  }),
  HARD('Very soft focus', { blur: 4, chroma420: true }),
  HARD('Blur 5', { blur: 5, chroma420: true }),
  HARD('Tiny (~3.5px cells)', { scale: 0.22, chroma420: true }),
  HARD('Tiny + blur', { scale: 0.22, blur: 1, chroma420: true }),
  HARD('Tilted 40%', { tilt: 0.4, chroma420: true }),
  HARD('Rotated 30° + tilted 30%', { rotate: 30, tilt: 0.3, scale: 0.55, chroma420: true }),
  HARD('Strong glare', { glare: 0.6, glareRadius: 160, chroma420: true }),
  HARD('Very noisy', { noise: 30, chroma420: true }),
  HARD('Lens distortion 3%', { barrel: 0.03, scale: 0.75, chroma420: true }),
  HARD('Lens distortion 6%', { barrel: 0.06, scale: 0.8, chroma420: true }),
  HARD('Everything at once', {
    gamma: 1.15,
    contrast: 1.25,
    saturation: 1.3,
    blur: 2,
    tilt: 0.2,
    rotate: 12,
    whiteBalance: [1.1, 0.95, 0.75],
    noise: 16,
    glare: 0.3,
    glareRadius: 90,
    chroma420: true,
    barrel: 0.03,
  }),
];

function solve(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const m = matrix.map((row, i) => [...row, rhs[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let j = c; j <= n; j++) m[r][j] -= f * m[c][j];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

function rng(seed: number) {
  let s = seed % 2147483647 || 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** Films `source` into a square frame of `frame` pixels under `c`. */
export function shoot(source: Pixels, c: CameraConditions, frame = 640, seed = 3): Pixels {
  const W = frame;
  const C = W / 2;
  const k = W / 640;
  const random = rng(seed);
  const half = (W * (c.scale ?? 0.6)) / 2;
  const t = c.tilt ?? 0;
  const rot = ((c.rotate ?? 0) * Math.PI) / 180;
  const base = [
    [-half * (1 - t), -half],
    [half * (1 - t * 0.2), -half * (1 - t * 0.5)],
    [-half, half],
    [half, half * (1 + t * 0.3)],
  ];
  const corners = base.map(([x, y]) => [
    C + x * Math.cos(rot) - y * Math.sin(rot),
    C + x * Math.sin(rot) + y * Math.cos(rot),
  ]);
  const unit = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ];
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
  const bg = c.background ?? [20, 20, 22];
  const S = source.data;
  const SW = source.width;
  const SH = source.height;

  let img = new Float32Array(W * W * 3);
  const sub = [0.25, 0.75];
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0;
      let g = 0;
      let bl = 0;
      for (const sy of sub) {
        for (const sx of sub) {
          let X = x + sx;
          let Y = y + sy;
          if (c.barrel) {
            const dx = (X - C) / C;
            const dy = (Y - C) / C;
            const f = 1 + c.barrel * (dx * dx + dy * dy);
            X = C + dx * f * C;
            Y = C + dy * f * C;
          }
          const w = H[6] * X + H[7] * Y + 1;
          const u = (H[0] * X + H[1] * Y + H[2]) / w;
          const v = (H[3] * X + H[4] * Y + H[5]) / w;
          if (u >= 0 && u < 1 && v >= 0 && v < 1) {
            const i = (Math.floor(v * SH) * SW + Math.floor(u * SW)) * 4;
            r += S[i];
            g += S[i + 1];
            bl += S[i + 2];
          } else {
            r += bg[0];
            g += bg[1];
            bl += bg[2];
          }
        }
      }
      const o = (y * W + x) * 3;
      img[o] = r / 4;
      img[o + 1] = g / 4;
      img[o + 2] = bl / 4;
    }
  }

  if (c.blur) {
    const radius = Math.round(c.blur * k);
    for (const horizontal of [true, false]) {
      const out = new Float32Array(img.length);
      for (let y = 0; y < W; y++) {
        for (let x = 0; x < W; x++) {
          for (let ch = 0; ch < 3; ch++) {
            let sum = 0;
            let n = 0;
            for (let d = -radius; d <= radius; d++) {
              const xx = horizontal ? x + d : x;
              const yy = horizontal ? y : y + d;
              if (xx < 0 || yy < 0 || xx >= W || yy >= W) continue;
              sum += img[(yy * W + xx) * 3 + ch];
              n++;
            }
            out[(y * W + x) * 3 + ch] = sum / n;
          }
        }
      }
      img = out;
    }
  }

  const gamma = c.gamma ?? 1;
  const contrast = c.contrast ?? 1;
  const saturation = c.saturation ?? 1;
  const wb = c.whiteBalance ?? [1, 1, 1];
  const exposure = c.exposure ?? 1;
  const noise = c.noise ?? 6;
  const glareR = (c.glareRadius ?? 140) * k;
  const data = new Uint8ClampedArray(W * W * 4);
  for (let p = 0; p < W * W; p++) {
    const x = p % W;
    const y = Math.floor(p / W);
    let v = [0, 1, 2].map((ch) => (img[p * 3 + ch] / 255) * exposure * wb[ch]);
    if (c.moire) {
      const m = 1 + c.moire * Math.sin(x * 0.9 + y * 0.35) * Math.sin(y * 0.8);
      v = v.map((value) => value * m);
    }
    if (c.glare) {
      const d = Math.hypot(x - W * 0.656, y - W * 0.344) / glareR;
      const boost = c.glare * Math.exp(-d * d);
      v = v.map((value) => value + boost);
    }
    v = v.map((value) => 0.5 + (Math.pow(Math.max(0, value), 1 / gamma) - 0.5) * contrast);
    const luma = 0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2];
    v = v.map((value) => luma + (value - luma) * saturation);
    for (let ch = 0; ch < 3; ch++) data[p * 4 + ch] = v[ch] * 255 + (random() - 0.5) * noise * 2;
    data[p * 4 + 3] = 255;
  }

  if (c.chroma420) {
    for (let y = 0; y < W; y += 2) {
      for (let x = 0; x < W; x += 2) {
        const block = [0, 1].flatMap((dy) => [0, 1].map((dx) => ((y + dy) * W + x + dx) * 4));
        let u = 0;
        let vv = 0;
        for (const q of block) {
          u += -0.169 * data[q] - 0.331 * data[q + 1] + 0.5 * data[q + 2];
          vv += 0.5 * data[q] - 0.419 * data[q + 1] - 0.081 * data[q + 2];
        }
        u /= 4;
        vv /= 4;
        for (const q of block) {
          const L = 0.299 * data[q] + 0.587 * data[q + 1] + 0.114 * data[q + 2];
          data[q] = L + 1.402 * vv;
          data[q + 1] = L - 0.344 * u - 0.714 * vv;
          data[q + 2] = L + 1.772 * u;
        }
      }
    }
  }
  return { width: W, height: W, data };
}

/** Renders a grid of cell colours with a white margin, at whole pixels per cell. */
export function renderCode(grid: string[][], quiet = 2, targetPx = 900): Pixels {
  const n = grid.length + 2 * quiet;
  const cell = Math.max(1, Math.round(targetPx / n));
  const size = n * cell;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  grid.forEach((row, r) =>
    row.forEach((hex, c) => {
      const R = parseInt(hex.slice(1, 3), 16);
      const G = parseInt(hex.slice(3, 5), 16);
      const B = parseInt(hex.slice(5, 7), 16);
      for (let y = 0; y < cell; y++) {
        for (let x = 0; x < cell; x++) {
          const o = (((quiet + r) * cell + y) * size + (quiet + c) * cell + x) * 4;
          data[o] = R;
          data[o + 1] = G;
          data[o + 2] = B;
        }
      }
    })
  );
  return { width: size, height: size, data };
}
