/**
 * Reed-Solomon error correction over GF(256) (primitive polynomial 0x11d, generator 2),
 * the same field QR codes use. A block of `n` bytes with `nsym` parity bytes can repair
 * up to floor(nsym / 2) corrupted bytes anywhere in the block. Blocks must be <= 255 bytes.
 *
 * Polynomials are arrays of coefficients, highest degree first.
 */

const PRIMITIVE = 0x11d;
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= PRIMITIVE;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

export const RS_MAX_BLOCK = 255;

export class ReedSolomonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReedSolomonError';
  }
}

function mul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function div(a: number, b: number): number {
  if (b === 0) throw new ReedSolomonError('Division by zero in GF(256).');
  if (a === 0) return 0;
  return EXP[(LOG[a] + 255 - LOG[b]) % 255];
}

function pow(a: number, power: number): number {
  if (a === 0) return 0;
  const e = (((LOG[a] * power) % 255) + 255) % 255;
  return EXP[e];
}

function inverse(a: number): number {
  if (a === 0) throw new ReedSolomonError('Zero has no inverse in GF(256).');
  return EXP[255 - LOG[a]];
}

function polyScale(p: number[], x: number): number[] {
  return p.map((c) => mul(c, x));
}

function polyAdd(p: number[], q: number[]): number[] {
  const r = new Array<number>(Math.max(p.length, q.length)).fill(0);
  for (let i = 0; i < p.length; i++) r[i + r.length - p.length] = p[i];
  for (let i = 0; i < q.length; i++) r[i + r.length - q.length] ^= q[i];
  return r;
}

function polyMul(p: number[], q: number[]): number[] {
  const r = new Array<number>(p.length + q.length - 1).fill(0);
  for (let j = 0; j < q.length; j++) {
    for (let i = 0; i < p.length; i++) {
      r[i + j] ^= mul(p[i], q[j]);
    }
  }
  return r;
}

function polyEval(p: ArrayLike<number>, x: number): number {
  let y = p[0];
  for (let i = 1; i < p.length; i++) y = mul(y, x) ^ p[i];
  return y;
}

/** Remainder of `dividend / divisor` (divisor must be monic). */
function polyRemainder(dividend: number[], divisor: number[]): number[] {
  const out = dividend.slice();
  for (let i = 0; i <= dividend.length - divisor.length; i++) {
    const coef = out[i];
    if (coef === 0) continue;
    for (let j = 1; j < divisor.length; j++) {
      if (divisor[j] !== 0) out[i + j] ^= mul(divisor[j], coef);
    }
  }
  return out.slice(out.length - (divisor.length - 1));
}

const generatorCache = new Map<number, number[]>();

function generator(nsym: number): number[] {
  let g = generatorCache.get(nsym);
  if (!g) {
    g = [1];
    for (let i = 0; i < nsym; i++) g = polyMul(g, [1, pow(2, i)]);
    generatorCache.set(nsym, g);
  }
  return g;
}

function checkSizes(dataLength: number, nsym: number) {
  if (!Number.isInteger(nsym) || nsym < 0) {
    throw new ReedSolomonError(`Parity size must be a non-negative integer, got ${nsym}.`);
  }
  if (dataLength + nsym > RS_MAX_BLOCK) {
    throw new ReedSolomonError(`Block of ${dataLength + nsym} bytes exceeds ${RS_MAX_BLOCK}.`);
  }
}

/** Returns the `nsym` parity bytes for `data`. */
export function rsEncode(data: ArrayLike<number>, nsym: number): Uint8Array {
  checkSizes(data.length, nsym);
  if (nsym === 0) return new Uint8Array(0);
  const gen = generator(nsym);
  const buffer = new Uint8Array(data.length + nsym);
  for (let i = 0; i < data.length; i++) buffer[i] = data[i];
  for (let i = 0; i < data.length; i++) {
    const coef = buffer[i];
    if (coef === 0) continue;
    for (let j = 1; j < gen.length; j++) buffer[i + j] ^= mul(gen[j], coef);
  }
  return buffer.slice(data.length);
}

function syndromes(block: ArrayLike<number>, nsym: number): number[] {
  // Leading 0 keeps the indexing used by the locator/evaluator maths below.
  const synd = [0];
  for (let i = 0; i < nsym; i++) synd.push(polyEval(block, pow(2, i)));
  return synd;
}

/** Berlekamp-Massey: finds the error locator polynomial from the syndromes. */
function errorLocator(synd: number[], nsym: number): number[] {
  let errLoc = [1];
  let oldLoc = [1];
  const shift = synd.length - nsym;

  for (let i = 0; i < nsym; i++) {
    const k = i + shift;
    let delta = synd[k];
    for (let j = 1; j < errLoc.length; j++) {
      delta ^= mul(errLoc[errLoc.length - 1 - j], synd[k - j]);
    }
    oldLoc = [...oldLoc, 0];
    if (delta !== 0) {
      if (oldLoc.length > errLoc.length) {
        const newLoc = polyScale(oldLoc, delta);
        oldLoc = polyScale(errLoc, inverse(delta));
        errLoc = newLoc;
      }
      errLoc = polyAdd(errLoc, polyScale(oldLoc, delta));
    }
  }

  while (errLoc.length && errLoc[0] === 0) errLoc.shift();
  if ((errLoc.length - 1) * 2 > nsym) {
    throw new ReedSolomonError('Too many errors to correct.');
  }
  return errLoc;
}

/** Chien search: positions (index into the block) where the locator has roots. */
function errorPositions(errLocReversed: number[], length: number): number[] {
  const expected = errLocReversed.length - 1;
  const positions: number[] = [];
  for (let i = 0; i < length; i++) {
    if (polyEval(errLocReversed, pow(2, i)) === 0) positions.push(length - 1 - i);
  }
  if (positions.length !== expected) {
    throw new ReedSolomonError('Could not locate all errors.');
  }
  return positions;
}

/** Forney algorithm: computes the error magnitudes and fixes them in place. */
function correctErrata(block: number[], synd: number[], positions: number[]): number[] {
  const coefPos = positions.map((p) => block.length - 1 - p);
  let errataLoc = [1];
  for (const p of coefPos) errataLoc = polyMul(errataLoc, polyAdd([1], [pow(2, p), 0]));

  const divisor = [1, ...new Array<number>(errataLoc.length).fill(0)];
  const errEval = polyRemainder(polyMul(synd.slice().reverse(), errataLoc), divisor);

  const X = coefPos.map((p) => pow(2, -(255 - p)));
  const magnitudes = new Array<number>(block.length).fill(0);

  for (let i = 0; i < X.length; i++) {
    const xiInv = inverse(X[i]);
    let locPrime = 1;
    for (let j = 0; j < X.length; j++) {
      if (j !== i) locPrime = mul(locPrime, 1 ^ mul(xiInv, X[j]));
    }
    if (locPrime === 0) throw new ReedSolomonError('Could not compute error magnitude.');
    const y = mul(X[i], polyEval(errEval, xiInv));
    magnitudes[positions[i]] = div(y, locPrime);
  }

  return block.map((value, i) => value ^ magnitudes[i]);
}

export type RsDecodeResult = {
  data: Uint8Array;
  corrected: number;
};

/**
 * Decodes a block of `data + parity` bytes, repairing up to floor(nsym / 2) byte errors.
 * Throws ReedSolomonError when the block is too damaged.
 */
export function rsDecode(block: ArrayLike<number>, nsym: number): RsDecodeResult {
  checkSizes(block.length - nsym, nsym);
  if (block.length < nsym) throw new ReedSolomonError('Block is shorter than its parity.');
  const dataLength = block.length - nsym;
  const original = Array.from(block);

  if (nsym === 0) return { data: Uint8Array.from(original), corrected: 0 };

  const synd = syndromes(original, nsym);
  if (synd.every((s) => s === 0)) {
    return { data: Uint8Array.from(original.slice(0, dataLength)), corrected: 0 };
  }

  const errLoc = errorLocator(synd, nsym);
  const positions = errorPositions(errLoc.slice().reverse(), original.length);
  const fixed = correctErrata(original, synd, positions);

  if (syndromes(fixed, nsym).some((s) => s !== 0)) {
    throw new ReedSolomonError('Could not correct block.');
  }
  return { data: Uint8Array.from(fixed.slice(0, dataLength)), corrected: positions.length };
}
