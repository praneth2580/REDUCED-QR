export type Point = { x: number; y: number };

export type Quad = {
  tl: Point;
  tr: Point;
  bl: Point;
  br: Point;
};

export type PixelBuffer = {
  width: number;
  height: number;
  data: ArrayLike<number>;
};

type RGB = { r: number; g: number; b: number };

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getPixel(image: PixelBuffer, x: number, y: number): RGB {
  const px = clamp(Math.round(x), 0, image.width - 1);
  const py = clamp(Math.round(y), 0, image.height - 1);
  const index = (py * image.width + px) * 4;
  return { r: image.data[index], g: image.data[index + 1], b: image.data[index + 2] };
}

/**
 * Bilinear sample written straight into `out` at `index` (RGB + opaque alpha). No objects
 * are allocated, since the warp calls this for every output pixel of every scan attempt.
 */
function sampleBilinearInto(image: PixelBuffer, x: number, y: number, out: Uint8ClampedArray, index: number) {
  const source = image.data;
  const width = image.width;
  if (x < 0 || y < 0 || x >= width - 1 || y >= image.height - 1) {
    const px = clamp(Math.round(x), 0, width - 1);
    const py = clamp(Math.round(y), 0, image.height - 1);
    const from = (py * width + px) * 4;
    out[index] = source[from];
    out[index + 1] = source[from + 1];
    out[index + 2] = source[from + 2];
    out[index + 3] = 255;
    return;
  }
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const a = (y0 * width + x0) * 4;
  const b = a + 4;
  const c = a + width * 4;
  const d = c + 4;
  for (let k = 0; k < 3; k++) {
    const top = source[a + k] * (1 - fx) + source[b + k] * fx;
    const bottom = source[c + k] * (1 - fx) + source[d + k] * fx;
    out[index + k] = top * (1 - fy) + bottom * fy;
  }
  out[index + 3] = 255;
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function redness(p: RGB): number {
  return p.r - (p.g + p.b) / 2;
}

function greenness(p: RGB): number {
  return p.g - (p.r + p.b) / 2;
}

function blueness(p: RGB): number {
  return p.b - (p.r + p.g) / 2;
}

function luma(p: RGB): number {
  return (p.r + p.g + p.b) / 3;
}

function chroma(p: RGB): number {
  return Math.max(p.r, p.g, p.b) - Math.min(p.r, p.g, p.b);
}

/**
 * Marker colours are strongly saturated: the marker's channel must clearly dominate the
 * other two, not just lead them. Without the ratio test, warm-lit wood, skin or cardboard
 * (e.g. 102,83,74) passes as "red" and drags marker corners off the code.
 */
const MARKER_DOMINANCE = 0.35;

function dominates(main: number, a: number, b: number): boolean {
  return main > 0 && (main - Math.max(a, b)) / main > MARKER_DOMINANCE;
}

function isRedFinder(p: RGB): boolean {
  return p.r > 90 && redness(p) > 22 && p.r > p.g + 18 && p.r > p.b + 18 && dominates(p.r, p.g, p.b);
}

function isBlueFinder(p: RGB): boolean {
  return p.b > 90 && blueness(p) > 22 && p.b > p.r + 18 && p.b > p.g + 18 && dominates(p.b, p.r, p.g);
}

function isGreenFinder(p: RGB): boolean {
  return p.g > 90 && greenness(p) > 22 && p.g > p.r + 18 && p.g > p.b + 18 && dominates(p.g, p.r, p.b);
}

function isDarkFinder(p: RGB): boolean {
  return luma(p) < 70 && chroma(p) < 55;
}

function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(M[row][col]) > Math.abs(M[pivot][col])) pivot = row;
    }
    if (Math.abs(M[pivot][col]) < 1e-10) return null;
    const swap = M[col];
    M[col] = M[pivot];
    M[pivot] = swap;
    const div = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= div;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      for (let j = col; j <= n; j++) M[row][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

function homography(from: Point[], to: Point[]): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i];
    const { x: u, y: v } = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solveLinear(A, b);
  if (!h) return null;
  return [...h, 1];
}

function applyH(H: number[], x: number, y: number): Point | null {
  const w = H[6] * x + H[7] * y + H[8];
  if (Math.abs(w) < 1e-8) return null;
  return {
    x: (H[0] * x + H[1] * y + H[2]) / w,
    y: (H[3] * x + H[4] * y + H[5]) / w,
  };
}

export function warpQuad(image: PixelBuffer, quad: Quad, outSize = 504): PixelBuffer | null {
  const last = outSize - 1;
  const H = homography(
    [
      { x: 0, y: 0 },
      { x: last, y: 0 },
      { x: 0, y: last },
      { x: last, y: last },
    ],
    [quad.tl, quad.tr, quad.bl, quad.br]
  );
  if (!H) return null;

  const data = new Uint8ClampedArray(outSize * outSize * 4);
  for (let y = 0; y < outSize; y++) {
    for (let x = 0; x < outSize; x++) {
      const src = applyH(H, x, y);
      const index = (y * outSize + x) * 4;
      if (!src) {
        data[index + 3] = 255;
        continue;
      }
      sampleBilinearInto(image, src.x, src.y, data, index);
    }
  }
  return { width: outSize, height: outSize, data };
}

type Blob = {
  points: Point[];
  cx: number;
  cy: number;
};

const MAX_BLOBS_PER_COLOUR = 14;
const MAX_QUAD_CANDIDATES = 3;

/** Labels 8-connected regions of pixels matching `match`, sampled every `stride` pixels. */
function colourBlobs(image: PixelBuffer, match: (p: RGB) => boolean, stride: number, minSize: number): Blob[] {
  const cols = Math.ceil(image.width / stride);
  const rows = Math.ceil(image.height / stride);
  const mask = new Uint8Array(cols * rows);
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      if (match(getPixel(image, cx * stride, cy * stride))) mask[cy * cols + cx] = 1;
    }
  }

  const blobs: Blob[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue;
    mask[start] = 2;
    stack.push(start);
    const points: Point[] = [];
    let sx = 0;
    let sy = 0;
    while (stack.length) {
      const idx = stack.pop() as number;
      const x = (idx % cols) * stride;
      const y = Math.floor(idx / cols) * stride;
      points.push({ x, y });
      sx += x;
      sy += y;
      const col = idx % cols;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nc = col + dx;
          const nidx = idx + dy * cols + dx;
          if (nc < 0 || nc >= cols || nidx < 0 || nidx >= mask.length || mask[nidx] !== 1) continue;
          mask[nidx] = 2;
          stack.push(nidx);
        }
      }
    }
    if (points.length >= minSize) {
      blobs.push({ points, cx: sx / points.length, cy: sy / points.length });
    }
  }
  return blobs;
}

function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  return sorted[Math.floor(sorted.length / 2)];
}

function farthestPoint(points: Point[], from: Point, within: Point, radius: number): Point | null {
  let best: Point | null = null;
  let bestDist = -1;
  for (const point of points) {
    if (dist(point, within) > radius) continue;
    const d = dist(point, from);
    if (d > bestDist) {
      best = point;
      bestDist = d;
    }
  }
  return best;
}

/**
 * Every marker is ringed by white cells, so the cell diagonally inside its outer corner
 * (cell 1,1 for the top-left marker) is always white. Random clusters of red/green/blue
 * data cells almost never have that, which makes this a strong marker check.
 *
 * It is self-calibrating: walking from the corner towards the centre, the marker colour
 * lasts exactly one cell diagonal, so the white cell's middle is 1.5x that run away.
 * Returns that run (one cell diagonal, in pixels) when the check passes, otherwise 0.
 */
function markerRun(image: PixelBuffer, corner: Point, centre: Point, match: (p: RGB) => boolean): number {
  const d = dist(corner, centre);
  if (d < 8) return 0;
  const ux = (centre.x - corner.x) / d;
  const uy = (centre.y - corner.y) / d;
  const at = (t: number) => getPixel(image, corner.x + ux * t, corner.y + uy * t);

  // Skip a pixel or two in case the corner landed just outside the marker.
  let t = 0;
  while (t < 3 && !match(at(t))) t += 0.5;
  let misses = 0;
  let run = t;
  for (; t < d / 3; t += 0.5) {
    if (match(at(t))) {
      misses = 0;
      run = t;
    } else if (++misses >= 5) {
      // 2.5px of non-marker colour ends the run; shorter gaps are edge/compression noise.
      break;
    }
  }
  if (run < 1.5) return 0;

  // Majority vote over a small patch: perspective can put the patch edge on the marker arm,
  // and one stray pixel should not veto a real marker.
  const probe = { x: corner.x + ux * run * 1.5, y: corner.y + uy * run * 1.5 };
  const radius = Math.max(1, run * 0.25);
  let white = 0;
  let total = 0;
  for (let i = -2; i <= 2; i++) {
    for (let j = -2; j <= 2; j++) {
      const p = getPixel(image, probe.x + (i / 2) * radius, probe.y + (j / 2) * radius);
      if (luma(p) > 140 && chroma(p) < 60) white++;
      total++;
    }
  }
  return white / total >= 0.6 ? run : 0;
}

function innerCellIsWhite(image: PixelBuffer, corner: Point, centre: Point, match: (p: RGB) => boolean): boolean {
  return markerRun(image, corner, centre, match) > 0;
}

function triangleShape(red: Point, blue: Point, green: Point): number {
  const rb = dist(red, blue);
  const rg = dist(red, green);
  if (rb < 40 || rg < 40) return -1;
  const ratio = Math.max(rb, rg) / Math.min(rb, rg);
  if (ratio > 1.8) return -1;
  const vx = blue.x - red.x;
  const vy = blue.y - red.y;
  const wx = green.x - red.x;
  const wy = green.y - red.y;
  // Red, blue, green run clockwise in image coordinates (y down) when the code is upright
  // or rotated; a mirror image would be anticlockwise.
  if (vx * wy - vy * wx <= 0) return -1;
  const cos = (vx * wx + vy * wy) / (rb * rg);
  if (Math.abs(cos) > 0.5) return -1;
  // Markers are the outermost features of the code, so among plausible triangles the
  // largest wins; a near-perfect right angle matters less (perspective skews it anyway).
  return ((1 - Math.abs(cos)) * Math.min(rb, rg) ** 2) / ratio;
}

type QuadCandidate = { quad: Quad; score: number };

function markerCorner(blob: Blob, centre: Point, span: number): Point | null {
  // Bound the search so a blob that merged with background cannot drag the corner away.
  return farthestPoint(blob.points, centre, { x: blob.cx, y: blob.cy }, span * 0.15);
}

/**
 * Finds the black marker's outer corner when the marker touches a dark background (a code
 * with no white margin shown on a dark screen), so it is not a separate blob.
 *
 * Every dark pixel near the guess is tested with the inner-white-cell check. For a point
 * t pixels outward of the true corner along the diagonal, the dark run is d + t (d = one
 * cell diagonal) and its probe lands in the white cell exactly when -d <= t <= d. So the
 * passing points form a band centred on the true corner, and their centroid is the corner
 * estimate. (The outermost passing point would be biased outward by up to a cell.)
 */
function cornerInDarkSurroundings(
  image: PixelBuffer,
  guess: Point,
  centre: Point,
  span: number,
  cellDiagonal: number
): Point | null {
  const step = Math.max(1, Math.round(cellDiagonal / 5));
  const bandCentroid = (around: Point, radius: number): Point | null => {
    let sumX = 0;
    let sumY = 0;
    let count = 0;
    for (let y = Math.round(around.y - radius); y <= around.y + radius; y += step) {
      for (let x = Math.round(around.x - radius); x <= around.x + radius; x += step) {
        if (x < 0 || y < 0 || x >= image.width || y >= image.height) continue;
        if (!isDarkFinder(getPixel(image, x, y))) continue;
        const run = markerRun(image, { x, y }, centre, isDarkFinder);
        // Perspective can make this marker bigger or smaller than the other three.
        if (run > cellDiagonal * 0.4 && run < cellDiagonal * 2.5) {
          sumX += x;
          sumY += y;
          count++;
        }
      }
    }
    return count ? { x: sumX / count, y: sumY / count } : null;
  };
  // The guess can be far off under strong tilt, cutting the band off at the window edge and
  // biasing the centroid. Search wide first, then re-centre a tight window on the result
  // so the whole band is inside it.
  let corner = bandCentroid(guess, Math.max(6, span * 0.12));
  for (let pass = 0; pass < 2 && corner; pass++) {
    corner = bandCentroid(corner, cellDiagonal * 2.5) ?? corner;
  }
  return corner;
}

/** Finds the code's four outer corners from its red/blue/green/black corner markers. */
export function locateFinderQuads(image: PixelBuffer): Quad[] {
  const stride = Math.max(1, Math.floor(Math.min(image.width, image.height) / 220));
  const minSize = 3;
  const refineRadius = 2 * stride + 2;
  const reds = colourBlobs(image, isRedFinder, stride, minSize);
  const blues = colourBlobs(image, isBlueFinder, stride, minSize);
  const greens = colourBlobs(image, isGreenFinder, stride, minSize);
  if (!reds.length || !blues.length || !greens.length) return [];

  // The median blob position sits inside the code even with coloured clutter around it
  // (data cells contribute hundreds of blobs, clutter only a few).
  const all = [...reds, ...blues, ...greens];
  const middle = { x: median(all.map((blob) => blob.cx)), y: median(all.map((blob) => blob.cy)) };

  // Keep only blobs that look like a marker: their outer corner faces away from the code
  // and the cell diagonally inside is white. This drops data-cell clusters and background
  // (a brown desk can pass as "red" under warm light) before the triple search.
  const markerLike = (blobs: Blob[], match: (p: RGB) => boolean) =>
    blobs
      .filter((blob) => {
        const seed = farthestPoint(blob.points, middle, { x: blob.cx, y: blob.cy }, Infinity);
        if (!seed) return false;
        const corner = refineOuterCorner(image, seed, match, middle, refineRadius);
        return innerCellIsWhite(image, corner, middle, match);
      })
      .sort((x, y) => y.points.length - x.points.length)
      .slice(0, MAX_BLOBS_PER_COLOUR);
  const redList = markerLike(reds, isRedFinder);
  const blueList = markerLike(blues, isBlueFinder);
  const greenList = markerLike(greens, isGreenFinder);
  let darks: Blob[] | null = null;

  const candidates: QuadCandidate[] = [];
  for (const red of redList) {
    for (const blue of blueList) {
      for (const green of greenList) {
        const shape = triangleShape(
          { x: red.cx, y: red.cy },
          { x: blue.cx, y: blue.cy },
          { x: green.cx, y: green.cy }
        );
        if (shape <= 0) continue;
        const sizes = [red.points.length, blue.points.length, green.points.length];
        const sizeRatio = Math.min(...sizes) / Math.max(...sizes);
        if (sizeRatio < 0.2) continue;

        const centre = { x: (blue.cx + green.cx) / 2, y: (blue.cy + green.cy) / 2 };
        const span = dist({ x: blue.cx, y: blue.cy }, { x: green.cx, y: green.cy });
        const seedTl = markerCorner(red, centre, span);
        const seedTr = markerCorner(blue, centre, span);
        const seedBl = markerCorner(green, centre, span);
        if (!seedTl || !seedTr || !seedBl) continue;
        const tl = refineOuterCorner(image, seedTl, isRedFinder, centre, refineRadius);
        const tr = refineOuterCorner(image, seedTr, isBlueFinder, centre, refineRadius);
        const bl = refineOuterCorner(image, seedBl, isGreenFinder, centre, refineRadius);
        const runs = [
          markerRun(image, tl, centre, isRedFinder),
          markerRun(image, tr, centre, isBlueFinder),
          markerRun(image, bl, centre, isGreenFinder),
        ];
        if (runs.some((run) => run === 0)) continue;
        const cellDiagonal = (runs[0] + runs[1] + runs[2]) / 3;

        // Bottom-right is the black marker. Perspective makes the parallelogram guess drift,
        // so the nearest dark blob is not enough: it must also pass the marker test, which
        // rules out dark data cells inside the code. Dark background beyond the paper can
        // pass that test too, so among passing blobs take the one nearest the guess.
        // With no passing blob (the marker merged into a dark background), search the
        // dark pixels near the guess directly; failing that, use the guess itself.
        const predicted = { x: tr.x + bl.x - tl.x, y: tr.y + bl.y - tl.y };
        darks ??= colourBlobs(image, isDarkFinder, stride, minSize);
        let br = predicted;
        let nearest = span * 0.25;
        for (const dark of darks) {
          if (dark.points.length > 4 * Math.max(...sizes)) continue;
          const seed = markerCorner(dark, centre, span);
          if (!seed || dist(seed, predicted) > nearest) continue;
          const corner = refineOuterCorner(image, seed, isDarkFinder, centre, refineRadius);
          const d = dist(corner, predicted);
          if (d < nearest && innerCellIsWhite(image, corner, centre, isDarkFinder)) {
            nearest = d;
            br = corner;
          }
        }
        if (br === predicted) br = cornerInDarkSurroundings(image, predicted, centre, span, cellDiagonal) ?? predicted;

        const quad = { tl, tr, bl, br };
        candidates.push({ quad, score: shape * Math.sqrt(sizeRatio) });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const picked: Quad[] = [];
  for (const { quad } of candidates) {
    const duplicate = picked.some((q) => dist(q.tl, quad.tl) < 6 && dist(q.tr, quad.tr) < 6 && dist(q.bl, quad.bl) < 6);
    if (!duplicate) picked.push(quad);
    if (picked.length >= MAX_QUAD_CANDIDATES) break;
  }
  return picked;
}

export function locateFinderQuad(image: PixelBuffer): Quad | null {
  return locateFinderQuads(image)[0] ?? null;
}

/** True when most of the 3×3 neighbourhood matches too, so lone noisy pixels are ignored. */
function isSolid(image: PixelBuffer, x: number, y: number, match: (pixel: RGB) => boolean): boolean {
  let hits = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (match(getPixel(image, x + dx, y + dy))) hits++;
    }
  }
  return hits >= 5;
}

/**
 * Moves a corner seed (found on the sparse sampling grid) to the exact outermost matching
 * pixel. The seed is within one sampling step of the true corner, so the search stays
 * local; a wide search could wander onto similar-looking background (e.g. a brown desk
 * that passes as "red" under warm light).
 */
function refineOuterCorner(
  image: PixelBuffer,
  seed: Point,
  match: (pixel: RGB) => boolean,
  awayFrom: Point,
  radius: number
): Point {
  const step = 1;
  let best = seed;
  let bestDist = dist(seed, awayFrom);
  for (let y = seed.y - radius; y <= seed.y + radius; y += step) {
    for (let x = seed.x - radius; x <= seed.x + radius; x += step) {
      if (x < 0 || y < 0 || x >= image.width || y >= image.height) continue;
      if (!match(getPixel(image, x, y))) continue;
      const d = dist({ x, y }, awayFrom);
      if (d > bestDist && isSolid(image, x, y, match)) {
        best = { x, y };
        bestDist = d;
      }
    }
  }
  return best;
}

function warpIfLargeEnough(image: PixelBuffer, quad: Quad, outSize: number): PixelBuffer | null {
  const side = Math.min(dist(quad.tl, quad.tr), dist(quad.tl, quad.bl));
  if (side < 48) return null;
  return warpQuad(image, quad, outSize);
}

/** Perspective-corrected crops for the best few marker candidates, best first. */
export function unwarpRqrCandidates(image: PixelBuffer, outSize = 504): PixelBuffer[] {
  return locateFinderQuads(image)
    .map((quad) => warpIfLargeEnough(image, quad, outSize))
    .filter((frame): frame is PixelBuffer => frame !== null);
}

export function unwarpRqr(image: PixelBuffer, outSize = 504): PixelBuffer | null {
  const quad = locateFinderQuad(image);
  return quad ? warpIfLargeEnough(image, quad, outSize) : null;
}
