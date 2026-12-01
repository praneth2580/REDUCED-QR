/**
 * Finds RQR v3 symbols in a photo using brightness only (like QR scanners): finder
 * patterns are 1:1:3:1:1 dark/light runs in every direction, which survive colour casts,
 * white balance and saturation changes that make colour-based detection fragile.
 */

export type PixelBuffer = {
  width: number;
  height: number;
  data: ArrayLike<number>;
};

export type Point = { x: number; y: number };

export type FinderCandidate = Point & { module: number; hits: number };

export type FinderTriple = { tl: FinderCandidate; tr: FinderCandidate; bl: FinderCandidate };

/** Binarised image: 1 = dark. Threshold is a fraction of the local mean brightness. */
export type Binary = { width: number; height: number; dark: Uint8Array; luma: Uint8Array };

/**
 * Dark = below this fraction of the local mean. Close to 1 keeps blurred finder rings at
 * their true width; lower values shrink the dark rings and break the 1:1:3:1:1 check.
 */
const LOCAL_THRESHOLD = 0.97;
/** Window radius as a fraction of the frame: small enough to ignore the bezel/background. */
const LOCAL_WINDOW = 1 / 32;

export function binarize(image: PixelBuffer, options: { threshold?: number; window?: number } = {}): Binary {
  const { width, height, data } = image;
  const luma = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    luma[i] = Math.round(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
  }
  // Integral image for O(1) local means over a square window around each pixel.
  const stride = width + 1;
  const integral = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      rowSum += luma[y * width + x];
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + rowSum;
    }
  }
  const radius = Math.max(8, Math.round(Math.min(width, height) * (options.window ?? LOCAL_WINDOW)));
  const factor = options.threshold ?? LOCAL_THRESHOLD;
  const dark = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const sum = integral[y1 * stride + x1] - integral[y0 * stride + x1] - integral[y1 * stride + x0] + integral[y0 * stride + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      dark[y * width + x] = luma[y * width + x] < mean * factor ? 1 : 0;
    }
  }
  return { width, height, dark, luma };
}

function isDark(b: Binary, x: number, y: number): boolean {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= b.width || yi >= b.height) return false;
  return b.dark[yi * b.width + xi] === 1;
}

/** Checks five run lengths (d, l, d, l, d) against 1:1:3:1:1. */
function finderRatio(runs: number[]): number | null {
  const total = runs.reduce((s, r) => s + r, 0);
  if (total < 7) return null;
  const module = total / 7;
  const slack = module * 0.6;
  if (Math.abs(runs[0] - module) > slack) return null;
  if (Math.abs(runs[1] - module) > slack) return null;
  if (Math.abs(runs[2] - 3 * module) > 3 * slack) return null;
  if (Math.abs(runs[3] - module) > slack) return null;
  if (Math.abs(runs[4] - module) > slack) return null;
  return module;
}

/**
 * Walks from a point through the centre run and the two rings on each side along (dx, dy).
 * Returns the five run lengths and the centre offset, or null if the pattern breaks.
 */
function runsThrough(b: Binary, x: number, y: number, dx: number, dy: number, limit: number) {
  if (!isDark(b, x, y)) return null;
  const walk = (sign: number) => {
    const counts = [0, 0, 0];
    let state = 0; // 0: centre dark, 1: light ring, 2: dark ring
    let steps = 0;
    for (let t = 1; t <= limit; t++) {
      const dark = isDark(b, x + sign * dx * t, y + sign * dy * t);
      if (state === 0 && !dark) state = 1;
      else if (state === 1 && dark) state = 2;
      else if (state === 2 && !dark) return { counts, steps };
      counts[state]++;
      steps = t;
    }
    return state === 2 ? { counts, steps } : null;
  };
  const forward = walk(1);
  const backward = walk(-1);
  if (!forward || !backward) return null;
  const centre = forward.counts[0] + backward.counts[0] + 1;
  const runs = [backward.counts[2], backward.counts[1], centre, forward.counts[1], forward.counts[2]];
  // Offset (along the line) from the start point to the middle of the centre run.
  const offset = (forward.counts[0] - backward.counts[0]) / 2;
  return { runs, offset };
}

export function findFinderCandidates(b: Binary): FinderCandidate[] {
  const candidates: FinderCandidate[] = [];
  const rowStep = Math.max(1, Math.floor(Math.min(b.width, b.height) / 400));
  const maxModule = Math.min(b.width, b.height) / 14;

  for (let y = 0; y < b.height; y += rowStep) {
    // Run-length encode the row.
    const starts: number[] = [];
    const lengths: number[] = [];
    const darks: number[] = [];
    let x = 0;
    while (x < b.width) {
      const dark = b.dark[y * b.width + x];
      let end = x + 1;
      while (end < b.width && b.dark[y * b.width + end] === dark) end++;
      starts.push(x);
      lengths.push(end - x);
      darks.push(dark);
      x = end;
    }

    for (let i = 0; i + 4 < lengths.length; i++) {
      if (!darks[i]) continue;
      const module = finderRatio(lengths.slice(i, i + 5));
      if (!module || module > maxModule) continue;
      const centreX = starts[i + 2] + lengths[i + 2] / 2;
      const limit = Math.ceil(module * 6);

      const vertical = runsThrough(b, centreX, y, 0, 1, limit);
      if (!vertical) continue;
      const vModule = finderRatio(vertical.runs);
      if (!vModule || Math.abs(vModule - module) > module * 0.6) continue;
      const centreY = y + vertical.offset;

      const horizontal = runsThrough(b, centreX, centreY, 1, 0, limit);
      if (!horizontal) continue;
      const hModule = finderRatio(horizontal.runs);
      if (!hModule) continue;
      const refinedX = centreX + horizontal.offset;

      // Diagonal check rejects most look-alikes in colourful data.
      const diagonal = runsThrough(b, refinedX, centreY, 1, 1, limit);
      if (!diagonal || !finderRatio(diagonal.runs)) continue;

      // A line through a square's centre is shortest along the square's own axes, so the
      // smallest of four directions is the true width (within 8%) at any rotation. Using
      // only the row would overestimate a 45°-rotated finder by √2.
      const width = (runs: number[] | undefined, scale: number) =>
        runs ? runs.reduce((sum, run) => sum + run, 0) * scale : Infinity;
      const anti = runsThrough(b, refinedX, centreY, 1, -1, limit);
      const size =
        Math.min(
          width(horizontal.runs, 1),
          width(vertical.runs, 1),
          width(diagonal.runs, Math.SQRT2),
          width(anti && finderRatio(anti.runs) ? anti.runs : undefined, Math.SQRT2)
        ) / 7;
      const existing = candidates.find((c) => Math.hypot(c.x - refinedX, c.y - centreY) < size * 2 && Math.abs(c.module - size) < size * 0.5);
      if (existing) {
        const w = existing.hits;
        existing.x = (existing.x * w + refinedX) / (w + 1);
        existing.y = (existing.y * w + centreY) / (w + 1);
        existing.module = (existing.module * w + size) / (w + 1);
        existing.hits++;
      } else {
        candidates.push({ x: refinedX, y: centreY, module: size, hits: 1 });
      }
      i += 4;
    }
  }
  return candidates.sort((a, b) => b.hits - a.hits);
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Finders smaller than this are noise: no symbol can be read at under ~2px per cell. */
const MIN_MODULE_PX = 2;
/** Largest grid is 145 cells, so finder centres are at most 138 cells apart (plus slack). */
const MAX_LEG_MODULES = 150;

/** Picks plausible (top-left, top-right, bottom-left) finder triples, best first. */
export function selectFinderTriples(candidates: FinderCandidate[], max = 3): FinderTriple[] {
  const pool = candidates.slice(0, 12);
  const scored: Array<{ triple: FinderTriple; score: number }> = [];
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      for (let k = j + 1; k < pool.length; k++) {
        const points = [pool[i], pool[j], pool[k]];
        const modules = points.map((p) => p.module);
        if (Math.max(...modules) / Math.min(...modules) > 1.6) continue;
        // The corner (top-left) is opposite the longest side.
        const sides = [dist(points[1], points[2]), dist(points[0], points[2]), dist(points[0], points[1])];
        const cornerIndex = sides.indexOf(Math.max(...sides));
        const corner = points[cornerIndex];
        const [a, b] = points.filter((_, n) => n !== cornerIndex);
        const legA = dist(corner, a);
        const legB = dist(corner, b);
        const module = (modules[0] + modules[1] + modules[2]) / 3;
        if (module < MIN_MODULE_PX) continue;
        // Finder centres are (size - 7) cells apart: reject sizes the format cannot have.
        if (legA / module < 12 || legB / module < 12) continue;
        if (legA / module > MAX_LEG_MODULES || legB / module > MAX_LEG_MODULES) continue;
        if (Math.max(legA, legB) / Math.min(legA, legB) > 1.7) continue;
        const cos = ((a.x - corner.x) * (b.x - corner.x) + (a.y - corner.y) * (b.y - corner.y)) / (legA * legB);
        if (Math.abs(cos) > 0.45) continue;
        // Top-right is the one reached clockwise from top-left (y points down).
        const cross = (a.x - corner.x) * (b.y - corner.y) - (a.y - corner.y) * (b.x - corner.x);
        const [tr, bl] = cross > 0 ? [a, b] : [b, a];
        const consistency = Math.min(...modules) / Math.max(...modules);
        const hits = Math.min(corner.hits, a.hits, b.hits);
        scored.push({ triple: { tl: corner, tr, bl }, score: (1 - Math.abs(cos)) * consistency * Math.sqrt(hits) });
      }
    }
  }
  return scored.sort((x, y) => y.score - x.score).slice(0, max).map((s) => s.triple);
}

/**
 * How well a 5×5 alignment pattern (dark centre, light ring, dark outer ring) fits at
 * `centre`, sampling one point per cell along the local cell axes `ex` and `ey`.
 * Returns the fraction of the 25 cells that match (1 = perfect).
 */
function alignmentScore(b: Binary, centre: Point, ex: Point, ey: Point): number {
  let matches = 0;
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      const expectDark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
      const dark = isDark(b, centre.x + c * ex.x + r * ey.x, centre.y + c * ex.y + r * ey.y);
      if (dark === expectDark) matches++;
    }
  }
  return matches / 25;
}

/** Below this, a match is not trusted (a random 5×5 patch scores 23/25 about 1 in 10^5). */
const ALIGNMENT_MIN_SCORE = 0.88;

/**
 * Finds an alignment pattern near `predicted` by template matching the whole 5×5 pattern
 * along the local cell axes. Random colour data often contains light-dark-light runs, so
 * matching the full template (not just a run) is what keeps false matches out.
 */
export function findAlignment(b: Binary, predicted: Point, ex: Point, ey: Point, radius: number): Point | null {
  const module = Math.min(Math.hypot(ex.x, ex.y), Math.hypot(ey.x, ey.y));
  const step = Math.max(1, module / 3);
  let bestScore = 0;
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  let bestDistance = Infinity;
  for (let oy = -radius; oy <= radius; oy += step) {
    for (let ox = -radius; ox <= radius; ox += step) {
      const point = { x: predicted.x + ox, y: predicted.y + oy };
      const score = alignmentScore(b, point, ex, ey);
      if (score < ALIGNMENT_MIN_SCORE || score < bestScore - 1e-9) continue;
      const distance = Math.hypot(ox, oy);
      if (score > bestScore + 1e-9) {
        bestScore = score;
        sumX = sumY = count = 0;
        bestDistance = distance;
      }
      // Average the positions that tie for the best score: a sub-cell centre estimate.
      // Ties far from the nearest best position belong to a different pattern.
      if (distance > bestDistance + 2 * module) continue;
      bestDistance = Math.min(bestDistance, distance);
      sumX += point.x;
      sumY += point.y;
      count++;
    }
  }
  return count ? { x: sumX / count, y: sumY / count } : null;
}

/**
 * Outer edge of a finder along a direction: walk from the centre through the dark core,
 * the light ring and the dark ring to the first light pixel beyond it. The edge lies 3.5
 * cells from the centre, which gives extra reference points for a perspective fit.
 */
export function finderEdge(b: Binary, centre: Point, direction: Point, module: number): Point | null {
  const step = 0.25;
  const limit = module * 6;
  // A change of state only counts if it lasts a third of a cell, so single noisy pixels
  // cannot end a ring early.
  const hold = Math.max(1, module / 3);
  const darkAt = (t: number) => isDark(b, centre.x + direction.x * t, centre.y + direction.y * t);
  const holds = (t: number, dark: boolean) => {
    for (let u = t; u < t + hold; u += step) if (darkAt(u) !== dark) return false;
    return true;
  };
  let state = 0; // 0 core (dark), 1 light ring, 2 dark ring
  for (let t = 0; t <= limit; t += step) {
    const dark = darkAt(t);
    if (state === 0 && !dark && holds(t, false)) state = 1;
    else if (state === 1 && dark && holds(t, true)) state = 2;
    else if (state === 2 && !dark && holds(t, false)) {
      const edge = t - step / 2;
      if (edge < module * 2.5 || edge > module * 5) return null;
      return { x: centre.x + direction.x * edge, y: centre.y + direction.y * edge };
    }
  }
  return null;
}

// ---------- projective geometry ----------

function solve(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const m = matrix.map((row, i) => [...row, rhs[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const f = m[row][col] / m[col][col];
      for (let j = col; j <= n; j++) m[row][j] -= f * m[col][j];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/** Maps symbol coordinates (x = column, y = row, in modules) to image pixels. */
export type Transform = (x: number, y: number) => Point;

export function homography(from: Point[], to: Point[]): Transform | null {
  const A: number[][] = [];
  const rhs: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i];
    const { x: u, y: v } = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    rhs.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    rhs.push(v);
  }
  const h = solve(A, rhs);
  if (!h) return null;
  return (x, y) => {
    const w = h[6] * x + h[7] * y + 1;
    return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
  };
}

/** Hartley normalisation: centre the points and scale them to unit average distance. */
function normaliser(points: Point[]) {
  const mx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const my = points.reduce((s, p) => s + p.y, 0) / points.length;
  const spread = points.reduce((s, p) => s + Math.hypot(p.x - mx, p.y - my), 0) / points.length || 1;
  const k = Math.SQRT2 / spread;
  return { apply: (p: Point) => ({ x: (p.x - mx) * k, y: (p.y - my) * k }), undo: (p: Point) => ({ x: p.x / k + mx, y: p.y / k + my }) };
}

/** Least-squares perspective map through four or more correspondences. */
export function fitHomography(from: Point[], to: Point[]): Transform | null {
  if (from.length < 4) return null;
  if (from.length === 4) return homography(from, to);
  const nf = normaliser(from);
  const nt = normaliser(to);
  const ata = Array.from({ length: 8 }, () => new Array<number>(8).fill(0));
  const atb = new Array<number>(8).fill(0);
  for (let i = 0; i < from.length; i++) {
    const { x, y } = nf.apply(from[i]);
    const { x: u, y: v } = nt.apply(to[i]);
    for (const [row, rhs] of [
      [[x, y, 1, 0, 0, 0, -u * x, -u * y], u],
      [[0, 0, 0, x, y, 1, -v * x, -v * y], v],
    ] as Array<[number[], number]>) {
      for (let a = 0; a < 8; a++) {
        atb[a] += row[a] * rhs;
        for (let b = 0; b < 8; b++) ata[a][b] += row[a] * row[b];
      }
    }
  }
  const h = solve(ata, atb);
  if (!h) return null;
  return (x, y) => {
    const p = nf.apply({ x, y });
    const w = h[6] * p.x + h[7] * p.y + 1;
    return nt.undo({ x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w });
  };
}

/** Least-squares affine map (no perspective) through three or more correspondences. */
export function fitAffine(from: Point[], to: Point[]): Transform | null {
  if (from.length < 3) return null;
  const ata = Array.from({ length: 3 }, () => new Array<number>(3).fill(0));
  const atu = new Array<number>(3).fill(0);
  const atv = new Array<number>(3).fill(0);
  for (let i = 0; i < from.length; i++) {
    const row = [from[i].x, from[i].y, 1];
    for (let a = 0; a < 3; a++) {
      atu[a] += row[a] * to[i].x;
      atv[a] += row[a] * to[i].y;
      for (let b = 0; b < 3; b++) ata[a][b] += row[a] * row[b];
    }
  }
  const hx = solve(ata, atu);
  const hy = solve(ata, atv);
  if (!hx || !hy) return null;
  return (x, y) => ({ x: hx[0] * x + hx[1] * y + hx[2], y: hy[0] * x + hy[1] * y + hy[2] });
}

export function affine(from: Point[], to: Point[]): Transform | null {
  // Completes the parallelogram for a fourth point, then uses the homography solver.
  const fourthFrom = { x: from[1].x + from[2].x - from[0].x, y: from[1].y + from[2].y - from[0].y };
  const fourthTo = { x: to[1].x + to[2].x - to[0].x, y: to[1].y + to[2].y - to[0].y };
  return homography([...from, fourthFrom], [...to, fourthTo]);
}
