import { useEffect, useMemo, useRef, useState } from 'react';
import { type CurvePoint } from '../compare';

type Props = { curve: CurvePoint[] };

const RQR = 'var(--color-series-rqr)';
const QR = 'var(--color-series-qr)';

const fmt = (n: number) => n.toLocaleString('en-US');

/**
 * Printed side length (cells, quiet zone included) against message length, for both formats.
 * Sizes jump between discrete grid sizes, so both series are drawn as steps.
 */
export function CapacityChart({ curve }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  // Lay out at the real on-screen width so text stays 12px on phones instead of shrinking.
  const [W, setW] = useState(720);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) =>
      setW(Math.max(280, Math.round(entry.contentRect.width)))
    );
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const narrow = W < 520;
  const H = narrow ? 280 : 340;
  const M = { top: narrow ? 30 : 20, right: narrow ? 84 : 120, bottom: 48, left: narrow ? 36 : 52 };

  const maxX = curve[curve.length - 1]?.chars ?? 1;
  const maxY = 200;
  const x = (v: number) => M.left + (v / maxX) * (W - M.left - M.right);
  const y = (v: number) => H - M.bottom - (v / maxY) * (H - M.top - M.bottom);

  const paths = useMemo(() => {
    const step = (key: 'rqr' | 'qr') => {
      const points = curve.filter((p) => p[key] !== null);
      if (!points.length) return { d: '', last: null as CurvePoint | null };
      let d = `M${x(0)},${y(points[0][key] as number)}`;
      let prev = points[0][key] as number;
      for (const p of points) {
        const value = p[key] as number;
        if (value !== prev) d += `H${x(p.chars)}V${y(value)}`;
        prev = value;
      }
      d += `H${x(points[points.length - 1].chars)}`;
      return { d, last: points[points.length - 1] };
    };
    return { rqr: step('rqr'), qr: step('qr') };
    // x/y depend only on the layout (W) and maxX
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curve, maxX, W]);

  const tickCount = narrow ? 3 : 6;
  const xTicks = Array.from(
    { length: tickCount },
    (_, i) => Math.round((maxX * i) / (tickCount - 1) / 1000) * 1000
  );
  const yTicks = [0, 50, 100, 150, 200];

  const onMove = (event: React.PointerEvent<SVGRectElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const box = svg.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * W;
    const value = ((px - M.left) / (W - M.left - M.right)) * maxX;
    let best = 0;
    for (let i = 1; i < curve.length; i++)
      if (Math.abs(curve[i].chars - value) < Math.abs(curve[best].chars - value)) best = i;
    setHover(best);
  };

  const point = hover !== null ? curve[hover] : null;
  const ratio = point?.rqr && point.qr ? (point.qr * point.qr) / (point.rqr * point.rqr) : null;

  return (
    <figure>
      <div
        className='mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-slate-700'
        aria-hidden='true'
      >
        <LegendKey colour={RQR} label='RQR' />
        <LegendKey colour={QR} label='QR Code (level M)' />
      </div>
      <div ref={boxRef} className='relative'>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          width={W}
          height={H}
          className='block h-auto w-full'
          role='img'
          aria-label='Printed code size against message length for RQR and QR Code'
        >
          {yTicks.map((t) => (
            <g key={t}>
              <line
                x1={M.left}
                x2={W - M.right}
                y1={y(t)}
                y2={y(t)}
                stroke='#e2e8f0'
                strokeWidth={1}
              />
              <text
                x={M.left - 10}
                y={y(t)}
                dy='0.32em'
                textAnchor='end'
                className='fill-slate-500 text-[12px] tabular-nums'
              >
                {t}
              </text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text
              key={t}
              x={x(t)}
              y={H - M.bottom + 20}
              textAnchor='middle'
              className='fill-slate-500 text-[12px] tabular-nums'
            >
              {t === 0 ? '0' : `${t / 1000}k`}
            </text>
          ))}
          <text
            x={M.left + (W - M.left - M.right) / 2}
            y={H - 8}
            textAnchor='middle'
            className='fill-slate-600 text-[12px]'
          >
            {narrow ? 'Message length (characters)' : 'Message length (characters of English text)'}
          </text>
          {narrow ? (
            <text x={0} y={12} className='fill-slate-600 text-[12px]'>
              Printed side (cells)
            </text>
          ) : (
            <text
              transform={`translate(14 ${M.top + (H - M.top - M.bottom) / 2}) rotate(-90)`}
              textAnchor='middle'
              className='fill-slate-600 text-[12px]'
            >
              Printed side (cells)
            </text>
          )}

          <path
            d={paths.qr.d}
            fill='none'
            stroke={QR}
            strokeWidth={2}
            strokeLinejoin='round'
            strokeLinecap='round'
          />
          <path
            d={paths.rqr.d}
            fill='none'
            stroke={RQR}
            strokeWidth={2}
            strokeLinejoin='round'
            strokeLinecap='round'
          />

          {paths.qr.last?.qr && (
            <g>
              <circle
                cx={x(paths.qr.last.chars)}
                cy={y(paths.qr.last.qr)}
                r={5}
                fill={QR}
                stroke='#fff'
                strokeWidth={2}
              />
              <text
                x={x(paths.qr.last.chars) + 10}
                y={y(paths.qr.last.qr) + 4}
                className='fill-slate-700 text-[12px] font-medium'
              >
                QR maximum
              </text>
              <text
                x={x(paths.qr.last.chars) + 10}
                y={y(paths.qr.last.qr) + 19}
                className='fill-slate-500 text-[11px]'
              >
                ~{fmt(paths.qr.last.chars)} chars
              </text>
            </g>
          )}
          {paths.rqr.last?.rqr && (
            <g>
              <circle
                cx={x(paths.rqr.last.chars)}
                cy={y(paths.rqr.last.rqr)}
                r={5}
                fill={RQR}
                stroke='#fff'
                strokeWidth={2}
              />
              <text
                x={x(paths.rqr.last.chars) + 10}
                y={y(paths.rqr.last.rqr) + 4}
                className='fill-slate-700 text-[12px] font-medium'
              >
                RQR
              </text>
            </g>
          )}

          {point && (
            <g pointerEvents='none'>
              <line
                x1={x(point.chars)}
                x2={x(point.chars)}
                y1={M.top}
                y2={H - M.bottom}
                stroke='#94a3b8'
                strokeWidth={1}
              />
              {point.qr && (
                <circle
                  cx={x(point.chars)}
                  cy={y(point.qr)}
                  r={5}
                  fill={QR}
                  stroke='#fff'
                  strokeWidth={2}
                />
              )}
              {point.rqr && (
                <circle
                  cx={x(point.chars)}
                  cy={y(point.rqr)}
                  r={5}
                  fill={RQR}
                  stroke='#fff'
                  strokeWidth={2}
                />
              )}
            </g>
          )}
          <rect
            x={M.left}
            y={M.top}
            width={W - M.left - M.right}
            height={H - M.top - M.bottom}
            fill='transparent'
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
        {point && (
          <div
            className='pointer-events-none absolute top-2 z-10 w-56 rounded-lg bg-white p-3 text-xs shadow-lg ring-1 ring-slate-200'
            style={{
              left: `clamp(0px, calc(${(x(point.chars) / W) * 100}% + 12px), calc(100% - 14rem))`,
            }}
          >
            <p className='font-semibold text-slate-900'>{fmt(point.chars)} characters</p>
            <TooltipRow
              colour={RQR}
              label='RQR'
              value={point.rqr ? `${point.rqr} cells` : 'too long'}
            />
            <TooltipRow
              colour={QR}
              label='QR'
              value={point.qr ? `${point.qr} cells` : 'too long'}
            />
            {ratio && <p className='mt-1 text-slate-600'>QR needs {ratio.toFixed(1)}× the area</p>}
          </div>
        )}
      </div>
      <details className='mt-3 text-sm'>
        <summary className='cursor-pointer text-slate-600 hover:text-slate-900'>
          Show as table
        </summary>
        <div className='mt-2 max-h-64 overflow-auto rounded-lg ring-1 ring-slate-200'>
          <table className='w-full text-left text-xs tabular-nums'>
            <thead className='sticky top-0 bg-slate-50 text-slate-600'>
              <tr>
                <th className='px-3 py-2 font-medium'>Characters</th>
                <th className='px-3 py-2 font-medium'>RQR side (cells)</th>
                <th className='px-3 py-2 font-medium'>QR side (cells)</th>
              </tr>
            </thead>
            <tbody>
              {curve
                .filter((_, i) => i % 6 === 5)
                .map((p) => (
                  <tr key={p.chars} className='border-t border-slate-100 text-slate-700'>
                    <td className='px-3 py-1.5'>{fmt(p.chars)}</td>
                    <td className='px-3 py-1.5'>{p.rqr ?? '—'}</td>
                    <td className='px-3 py-1.5'>{p.qr ?? 'too long'}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
      <figcaption className='mt-2 text-xs text-slate-500'>
        Printed side includes each format&apos;s required margin (QR: 4 cells, RQR: 2). QR uses
        error-correction level M; RQR keeps at least 25% of every block for repair. RQR sizes depend
        on how well the text compresses — English text is shown.
      </figcaption>
    </figure>
  );
}

function LegendKey({ colour, label }: { colour: string; label: string }) {
  return (
    <span className='inline-flex items-center gap-2'>
      <span className='h-0.5 w-5 rounded-full' style={{ background: colour }} />
      {label}
    </span>
  );
}

function TooltipRow({ colour, label, value }: { colour: string; label: string; value: string }) {
  return (
    <p className='mt-1 flex items-center gap-2 text-slate-700'>
      <span className='size-2 rounded-full' style={{ background: colour }} />
      <span className='w-8'>{label}</span>
      <span className='font-medium tabular-nums'>{value}</span>
    </p>
  );
}
