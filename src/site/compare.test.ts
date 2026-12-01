import { describe, expect, it } from 'vitest';
import qrcode from 'qrcode-generator';
import {
  QR_LEVEL,
  capacityCurve,
  makeQr,
  makeRqr,
  qrPrintedSide,
  qrSideFor,
  rqrPrintedSide,
} from './compare';
import { QR_BYTE_CAPACITY } from './qrCapacity';
import { LONG_SAMPLE, PRESETS, SAMPLES } from './samples';
import { decodeFromGrid } from '../encoders/rqr/decoder';

function qrFits(version: number, bytes: number): boolean {
  try {
    const qr = qrcode(version as Parameters<typeof qrcode>[0], QR_LEVEL);
    qr.addData('a'.repeat(bytes), 'Byte');
    qr.make();
    return true;
  } catch {
    return false;
  }
}

describe('QR capacity table', () => {
  it('matches the published level-M byte capacities', () => {
    expect(QR_BYTE_CAPACITY.M.slice(0, 5)).toEqual([14, 26, 42, 62, 84]);
    expect(QR_BYTE_CAPACITY.M[39]).toBe(2331);
  });

  it.each([1, 7, 20])(
    'is exact for version %i (fits at capacity, not one byte more)',
    (version) => {
      const capacity = QR_BYTE_CAPACITY.M[version - 1];
      expect(qrFits(version, capacity)).toBe(true);
      expect(qrFits(version, capacity + 1)).toBe(false);
    }
  );
});

describe('live comparison', () => {
  it('produces a real QR Code whose version matches the capacity table', () => {
    for (const preset of PRESETS.filter((p) => p.id !== 'long')) {
      const qr = makeQr(preset.text);
      expect(qr.ok).toBe(true);
      if (qr.ok) expect(qr.size).toBe(qrSideFor(qr.bytes));
    }
  });

  it('produces RQR codes that decode back to the message', () => {
    for (const text of Object.values(SAMPLES)) {
      const rqr = makeRqr(text);
      expect(rqr.ok).toBe(true);
      if (rqr.ok) expect(decodeFromGrid(rqr.grid).text).toBe(text);
    }
  });

  it('reports text beyond QR’s limit instead of failing', () => {
    const long = LONG_SAMPLE.slice(0, 3000);
    expect(makeQr(long).ok).toBe(false);
    expect(makeRqr(long).ok).toBe(true);
  });

  it('gives RQR the smaller printed code for typical messages', () => {
    for (const text of [SAMPLES.url, SAMPLES.contact, SAMPLES.paragraph]) {
      const rqr = makeRqr(text);
      const qr = makeQr(text);
      if (!rqr.ok || !qr.ok) throw new Error('encoding failed');
      expect(rqrPrintedSide(rqr.gridSize)).toBeLessThan(qrPrintedSide(qr.size));
    }
  });

  it('capacity curve grows monotonically and QR stops at its limit', () => {
    const curve = capacityCurve(LONG_SAMPLE, 10000, 40);
    for (let i = 1; i < curve.length; i++) {
      expect(curve[i].rqr ?? 0).toBeGreaterThanOrEqual(curve[i - 1].rqr ?? 0);
      if (curve[i].qr !== null) expect(curve[i].qr).toBeGreaterThanOrEqual(curve[i - 1].qr ?? 0);
    }
    expect(curve.at(-1)?.qr).toBeNull();
    expect(curve.at(-1)?.rqr).not.toBeNull();
  });
});
