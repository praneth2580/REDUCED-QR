import { useMemo, useState } from 'react';
import { encode } from '../../encoders/rqr/encoder';
import { CellKind, FINDER_SIZE, layoutFor } from '../../encoders/rqr/layout';
import { LONG_SAMPLE } from '../samples';

type Part = 'finder' | 'alignment' | 'format' | 'palette' | 'data';

const PARTS: Array<{ id: Part; label: string; text: string }> = [
  {
    id: 'finder',
    label: 'Finder patterns',
    text: 'Three black-and-white squares the scanner finds first. Brightness only, so coloured light can’t fool them.',
  },
  {
    id: 'alignment',
    label: 'Alignment patterns',
    text: 'Small squares across larger codes that correct tilt, lens distortion and curved paper.',
  },
  {
    id: 'format',
    label: 'Format information',
    text: 'The grid size, in black-and-white cells with their own error correction, stored twice.',
  },
  {
    id: 'palette',
    label: 'Colour palette',
    text: 'One cell of each of the 8 colours near every corner, so colours are judged against the same photo.',
  },
  {
    id: 'data',
    label: 'Data + error correction',
    text: 'Your message (compressed when that helps) plus Reed-Solomon repair data, 3 bits per cell.',
  },
];

/** Interactive diagram of a real RQR code: highlight each structural part. */
export function Anatomy() {
  const [active, setActive] = useState<Part | null>(null);
  const { grid, size, partOf } = useMemo(() => {
    const encoded = encode(LONG_SAMPLE.slice(0, 900));
    const n = encoded.gridSize;
    const layout = layoutFor(n);
    const near = (r: number, c: number, [ar, ac]: [number, number]) =>
      Math.abs(r - ar) <= 2 && Math.abs(c - ac) <= 2;
    const inFinder = (r: number, c: number) =>
      (r <= FINDER_SIZE && c <= FINDER_SIZE) ||
      (r <= FINDER_SIZE && c >= n - FINDER_SIZE - 1) ||
      (r >= n - FINDER_SIZE - 1 && c <= FINDER_SIZE);
    const part = (r: number, c: number): Part => {
      const kind = layout.kinds[r * n + c];
      if (kind === CellKind.Format) return 'format';
      if (kind === CellKind.Palette) return 'palette';
      if (kind === CellKind.Data) return 'data';
      if (inFinder(r, c)) return 'finder';
      return layout.alignments.some((a) => near(r, c, a)) ? 'alignment' : 'finder';
    };
    return { grid: encoded.grid, size: n, partOf: part };
  }, []);

  return (
    <div className='grid items-center gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'>
      <svg
        viewBox={`-2 -2 ${size + 4} ${size + 4}`}
        className='mx-auto w-full max-w-md rounded-xl bg-white shadow-sm ring-1 ring-slate-200'
        role='img'
        aria-label='Diagram of an RQR code'
      >
        <rect x={-2} y={-2} width={size + 4} height={size + 4} fill='#fff' />
        {grid.map((row, r) =>
          row.map((colour, c) => {
            const dim = active !== null && partOf(r, c) !== active;
            return (
              <rect
                key={`${r}-${c}`}
                x={c}
                y={r}
                width={1.02}
                height={1.02}
                fill={colour}
                opacity={dim ? 0.12 : 1}
              />
            );
          })
        )}
      </svg>
      <ul className='space-y-2'>
        {PARTS.map((part) => (
          <li key={part.id}>
            <button
              type='button'
              onMouseEnter={() => setActive(part.id)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(part.id)}
              onBlur={() => setActive(null)}
              onClick={() => setActive((current) => (current === part.id ? null : part.id))}
              aria-pressed={active === part.id}
              className={`w-full rounded-xl px-4 py-3 text-left ring-1 transition-colors ring-inset ${active === part.id ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-900 ring-slate-200 hover:bg-slate-50'}`}
            >
              <span className='block text-sm font-semibold'>{part.label}</span>
              <span
                className={`block text-sm ${active === part.id ? 'text-slate-300' : 'text-slate-600'}`}
              >
                {part.text}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
