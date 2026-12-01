const CELLS = [
  '#ef4444',
  '#facc15',
  '#22c55e',
  '#d946ef',
  '#ffffff',
  '#06b6d4',
  '#3b82f6',
  '#22c55e',
  '#ef4444',
];

/** The RQR mark: a 3×3 grid of code colours on an ink tile, plus the wordmark. */
export function Logo({ withWordmark = true }: { withWordmark?: boolean }) {
  return (
    <span className='inline-flex items-center gap-2'>
      <svg viewBox='0 0 32 32' className='size-8' aria-hidden='true'>
        <rect width='32' height='32' rx='7' fill='#0f172a' />
        {CELLS.map((fill, i) => (
          <rect
            key={i}
            x={7 + (i % 3) * 6.5}
            y={7 + Math.floor(i / 3) * 6.5}
            width='5'
            height='5'
            rx='1'
            fill={fill}
          />
        ))}
      </svg>
      {withWordmark && (
        <span className='text-lg font-extrabold tracking-tight text-slate-900'>RQR</span>
      )}
    </span>
  );
}
