/**
 * Detection and geometry for the compact (two-finder) layout: finder pairs on the
 * top-left/bottom-right diagonal. A pair is ambiguous under 180° rotation, so both
 * orientations are tried; the format strip settles it.
 */
import {
  binarize,
  findAlignment,
  findFinderCandidates,
  finderEdge,
  fitAffine,
  fitHomography,
  type Binary,
  type FinderCandidate,
  type PixelBuffer,
  type Point,
  type Transform,
} from '../detect';
import {
  BINARIZATIONS,
  SAMPLE_SHIFTS,
  SizeMismatch,
  cellSampler,
  sizeGuesses,
  type SymbolReader,
} from '../decoder';
import type { Layout } from '../layout';

export type FinderPair = { tl: FinderCandidate; br: FinderCandidate };

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function estimatePairSize(pair: FinderPair): number {
  const module = (pair.tl.module + pair.br.module) / 2;
  return dist(pair.tl, pair.br) / (module * Math.SQRT2) + 7;
}

/** Plausible finder pairs (both orientations), best first. */
export function selectFinderPairs(candidates: FinderCandidate[], max = 6): FinderPair[] {
  const pool = candidates.slice(0, 12);
  const scored: Array<{ pair: FinderPair; score: number }> = [];
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      const [a, b] = [pool[i], pool[j]];
      const consistency = Math.min(a.module, b.module) / Math.max(a.module, b.module);
      if (consistency < 0.6 || Math.min(a.module, b.module) < 2) continue;
      const size = estimatePairSize({ tl: a, br: b });
      if (size < 18 || size > 150) continue;
      const score = Math.sqrt(Math.min(a.hits, b.hits)) * consistency;
      scored.push({ pair: { tl: a, br: b }, score }, { pair: { tl: b, br: a }, score });
    }
  }
  return scored
    .sort((x, y) => y.score - x.score)
    .slice(0, max)
    .map((s) => s.pair);
}

/** Where the other two corners' finder centres would be if the code is square. */
function squareCorners(pair: FinderPair) {
  const c = { x: (pair.tl.x + pair.br.x) / 2, y: (pair.tl.y + pair.br.y) / 2 };
  const dx = pair.br.x - c.x;
  const dy = pair.br.y - c.y;
  return { tr: { x: c.x + dy, y: c.y - dx }, bl: { x: c.x - dy, y: c.y + dx } };
}

export function buildCompactTransform(
  binary: Binary,
  pair: FinderPair,
  size: number,
  layout: Layout,
  useEdges: boolean
): Transform | null {
  const { tr, bl } = squareCorners(pair);
  const from: Point[] = [
    { x: 3.5, y: 3.5 },
    { x: size - 3.5, y: size - 3.5 },
  ];
  const to: Point[] = [pair.tl, pair.br];
  const unit = (a: Point, b: Point) => {
    const length = dist(a, b) || 1;
    return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  };
  const across = unit(pair.tl, tr);
  const down = unit(pair.tl, bl);
  if (useEdges) {
    [pair.tl, pair.br].forEach((finder, n) => {
      for (const [direction, offset] of [
        [across, { x: 3.5, y: 0 }],
        [
          { x: -across.x, y: -across.y },
          { x: -3.5, y: 0 },
        ],
        [down, { x: 0, y: 3.5 }],
        [
          { x: -down.x, y: -down.y },
          { x: 0, y: -3.5 },
        ],
      ] as Array<[Point, Point]>) {
        const edge = finderEdge(binary, finder, direction, finder.module);
        if (!edge) continue;
        from.push({ x: from[n].x + offset.x, y: from[n].y + offset.y });
        to.push(edge);
      }
    });
  }
  // Two corners can't pin down perspective: start from an affine map (the square guess
  // supplies the missing corners when edges are unavailable).
  let map =
    from.length >= 4
      ? fitAffine(from, to)
      : fitAffine([...from, { x: size - 3.5, y: 3.5 }], [...to, tr]);
  if (!map) return null;

  const legs = dist(pair.tl, pair.br) / Math.SQRT2;
  const ordered = [...layout.alignments].sort(
    (a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1])
  );
  let perspective = false;
  for (const [row, col] of ordered) {
    const module = { x: col + 0.5, y: row + 0.5 };
    const predicted = map(module.x, module.y);
    const right = map(module.x + 1, module.y);
    const below = map(module.x, module.y + 1);
    const ex = { x: right.x - predicted.x, y: right.y - predicted.y };
    const ey = { x: below.x - predicted.x, y: below.y - predicted.y };
    const cell = Math.hypot(ex.x, ex.y);
    const radius = perspective ? 2.5 * cell : Math.max(3 * cell, legs * 0.1);
    const hit = findAlignment(binary, predicted, ex, ey, radius);
    if (!hit) continue;
    from.push(module);
    to.push(hit);
    // An alignment off the finder diagonal makes the perspective fit well conditioned.
    if (Math.abs(row - col) > 10) perspective = true;
    map = (perspective ? fitHomography(from, to) : fitAffine(from, to)) ?? map;
  }
  return map;
}

/** Like decodeImageWith, for compact two-finder symbols. */
export function decodeCompactWith<T>(
  image: PixelBuffer,
  reader: SymbolReader<T>,
  layoutFor: (size: number) => Layout
): T {
  let lastError: Error = new Error('No compact RQR code found.');
  for (const options of BINARIZATIONS) {
    const binary = binarize(image, options);
    for (const pair of selectFinderPairs(findFinderCandidates(binary))) {
      const tried = new Set<number>();
      const queue = sizeGuesses(estimatePairSize(pair));
      while (queue.length) {
        const size = queue.shift() as number;
        if (tried.has(size)) continue;
        tried.add(size);
        let jumped = false;
        for (const useEdges of [true, false]) {
          const map = buildCompactTransform(binary, pair, size, layoutFor(size), useEdges);
          if (!map) continue;
          const cell = cellSampler(image, map);
          for (const [dx, dy] of SAMPLE_SHIFTS) {
            try {
              return reader(size, cell, dx, dy);
            } catch (error) {
              if (error instanceof SizeMismatch) {
                queue.unshift(error.size);
                jumped = true;
                break;
              }
              lastError = error instanceof Error ? error : new Error(String(error));
              if (lastError.message.startsWith('Could not read the RQR format')) break;
            }
          }
          if (jumped) break;
        }
      }
    }
  }
  throw lastError;
}
