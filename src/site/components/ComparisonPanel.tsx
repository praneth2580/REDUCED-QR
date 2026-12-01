import { useDeferredValue, useMemo, useState } from 'react';
import { CodeCanvas } from './CodeCanvas';
import { Card } from './ui';
import {
  QR_LEVEL,
  QR_QUIET_ZONE,
  QR_RECOVERY,
  makeQr,
  makeRqr,
  qrCells,
  qrPrintedSide,
  rqrPrintedSide,
} from '../compare';
import { QUIET_ZONE_CELLS } from '../../encoders/rqr/render';
import { PAYLOAD_MODE_NAMES } from '../../encoders/rqr/payload';
import { PRESETS } from '../samples';

type Props = {
  initialText: string;
  /** Largest on-screen size (px) for the bigger of the two codes. */
  maxPx?: number;
  showPresets?: boolean;
  showDetails?: boolean;
};

const fmt = (n: number) => n.toLocaleString('en-US');
const pct = (n: number) => `${Math.round(n * 100)}%`;

/** Live side-by-side: the same text as RQR and as a standard QR Code, at the same cell size. */
export function ComparisonPanel({
  initialText,
  maxPx = 300,
  showPresets = true,
  showDetails = true,
}: Props) {
  const [text, setText] = useState(initialText);
  const deferred = useDeferredValue(text);
  const rqr = useMemo(() => (deferred ? makeRqr(deferred) : null), [deferred]);
  const qr = useMemo(() => (deferred ? makeQr(deferred) : null), [deferred]);

  const rqrSide = rqr?.ok ? rqrPrintedSide(rqr.gridSize) : null;
  const qrSide = qr?.ok ? qrPrintedSide(qr.size) : null;
  // One cell size for both, so the on-screen size difference is the real one.
  const cellPx = Math.max(1, Math.floor(maxPx / Math.max(rqrSide ?? 1, qrSide ?? 1)));
  const areaRatio = rqrSide && qrSide ? (qrSide * qrSide) / (rqrSide * rqrSide) : null;

  return (
    <Card className='overflow-hidden'>
      <div className='border-b border-slate-200 p-4 sm:p-5'>
        <label htmlFor='compare-text' className='text-sm font-medium text-slate-700'>
          Your message
        </label>
        <textarea
          id='compare-text'
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={3}
          className='mt-2 block w-full resize-y rounded-lg border-0 px-3 py-2 font-mono text-sm text-slate-900 ring-1 ring-slate-300 ring-inset placeholder:text-slate-400 focus:ring-2 focus:ring-slate-900'
          placeholder='Type or paste anything…'
        />
        {showPresets && (
          <div className='mt-3 flex flex-wrap gap-2'>
            {PRESETS.map((preset) => (
              <button
                key={preset.id}
                type='button'
                onClick={() => setText(preset.text)}
                className='rounded-full px-3 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-300 ring-inset hover:bg-slate-50'
              >
                {preset.label}
              </button>
            ))}
            <span className='self-center text-xs text-slate-500'>
              {fmt(text.length)} characters
            </span>
          </div>
        )}
      </div>

      {!deferred ? (
        <p className='p-8 text-center text-slate-500'>Type a message to compare.</p>
      ) : (
        <>
          <div className='grid gap-6 p-4 sm:grid-cols-2 sm:p-6'>
            <Side
              title='RQR'
              subtitle={rqr?.ok ? `${rqr.gridSize}×${rqr.gridSize} cells · 8 colours` : undefined}
              highlight={areaRatio !== null && areaRatio > 1}
            >
              {rqr?.ok ? (
                <CodeCanvas
                  cells={rqr.grid}
                  quiet={QUIET_ZONE_CELLS}
                  cellPx={cellPx}
                  label='RQR code of your message'
                />
              ) : (
                <Unavailable>{rqr?.error}</Unavailable>
              )}
            </Side>
            <Side
              title='QR Code'
              subtitle={
                qr?.ok ? `${qr.size}×${qr.size} modules · version ${qr.version}` : undefined
              }
            >
              {qr?.ok ? (
                <CodeCanvas
                  cells={qrCells(qr.matrix)}
                  quiet={QR_QUIET_ZONE}
                  cellPx={cellPx}
                  label='QR code of your message'
                />
              ) : (
                <Unavailable>{qr?.error}</Unavailable>
              )}
            </Side>
          </div>

          <div
            className='border-t border-slate-200 bg-slate-50 px-4 py-4 sm:px-6'
            aria-live='polite'
          >
            <p className='text-center text-base font-semibold text-slate-900'>
              {areaRatio !== null
                ? areaRatio >= 1.05
                  ? `RQR uses ${pct(1 / areaRatio)} of the space — QR needs ${areaRatio.toFixed(1)}× the area.`
                  : areaRatio > 0.95
                    ? 'About the same size for this message.'
                    : `QR is smaller for this message (${pct(areaRatio)} of RQR's area).`
                : rqr?.ok && !qr?.ok
                  ? 'Too long for any QR Code — RQR still fits it.'
                  : !rqr?.ok
                    ? 'Too long for both formats.'
                    : ''}
            </p>
            {showDetails && rqr?.ok && (
              <dl className='mt-4 grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4'>
                <Detail
                  label='Printed size'
                  rqr={rqrSide ? `${rqrSide} cells` : '—'}
                  qr={qrSide ? `${qrSide} cells` : '—'}
                  hint='per side, margin included'
                />
                <Detail label='Bits per cell' rqr='3' qr='1' />
                <Detail
                  label='Data stored'
                  rqr={`${fmt(rqr.dataBytes)} B`}
                  qr={qr ? `${fmt(qr.bytes)} B` : '—'}
                  hint={`RQR: ${PAYLOAD_MODE_NAMES[rqr.encoding]}`}
                />
                <Detail
                  label='Damage it survives'
                  rqr={`~${pct(rqr.recoverable)}`}
                  qr={`~${pct(QR_RECOVERY)}`}
                  hint={`QR level ${QR_LEVEL}`}
                />
              </dl>
            )}
          </div>
        </>
      )}
    </Card>
  );
}

function Side({
  title,
  subtitle,
  highlight = false,
  children,
}: {
  title: string;
  subtitle?: string;
  highlight?: boolean;
  children: React.ReactNode;
}) {
  return (
    <figure className='flex flex-col items-center gap-3'>
      <div className='flex min-h-[120px] items-end justify-center'>{children}</div>
      <figcaption className='text-center'>
        <span
          className={`text-sm font-semibold ${highlight ? 'text-slate-900' : 'text-slate-700'}`}
        >
          {title}
        </span>
        {subtitle && <span className='block text-xs text-slate-500'>{subtitle}</span>}
      </figcaption>
    </figure>
  );
}

function Unavailable({ children }: { children: React.ReactNode }) {
  return (
    <div className='flex size-40 items-center justify-center rounded-lg border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500'>
      {children}
    </div>
  );
}

function Detail({
  label,
  rqr,
  qr,
  hint,
}: {
  label: string;
  rqr: string;
  qr: string;
  hint?: string;
}) {
  return (
    <div>
      <dt className='text-xs text-slate-500'>{label}</dt>
      <dd className='mt-0.5 font-semibold text-slate-900 tabular-nums'>
        RQR {rqr} <span className='font-normal text-slate-400'>·</span>{' '}
        <span className='font-medium text-slate-600'>QR {qr}</span>
      </dd>
      {hint && <dd className='text-xs text-slate-500'>{hint}</dd>}
    </div>
  );
}
