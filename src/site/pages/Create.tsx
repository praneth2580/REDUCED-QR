import { useDeferredValue, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CodeCanvas } from '../components/CodeCanvas';
import { Button, Card, Container, PageHeader, Stat } from '../components/ui';
import { makeRqr, rqrPrintedSide } from '../compare';
import { PRESETS, SAMPLES } from '../samples';
import { QUIET_ZONE_CELLS, paintRqr, rqrLayout } from '../../encoders/rqr/render';
import { PAYLOAD_MODE_NAMES } from '../../encoders/rqr/payload';

const fmt = (n: number) => n.toLocaleString('en-US');

/** Full-resolution PNG of a code: whole-pixel cells, white margin, ~1024px. */
function codePng(grid: string[][]): Promise<Blob | null> {
  const layout = rqrLayout(grid.length);
  const canvas = document.createElement('canvas');
  canvas.width = layout.size;
  canvas.height = layout.size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  paintRqr(ctx, grid, layout);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

export default function Create() {
  const [text, setText] = useState(SAMPLES.url);
  const deferred = useDeferredValue(text);
  const result = useMemo(() => (deferred ? makeRqr(deferred) : null), [deferred]);
  const [notice, setNotice] = useState('');
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const download = async () => {
    if (!result?.ok) return;
    const blob = await codePng(result.grid);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'rqr-code.png';
    link.click();
    URL.revokeObjectURL(url);
  };

  const share = async () => {
    if (!result?.ok) return;
    const blob = await codePng(result.grid);
    if (!blob) return;
    const file = new File([blob], 'rqr-code.png', { type: 'image/png' });
    if (!navigator.canShare?.({ files: [file] })) {
      setNotice('Sharing images isn’t supported here — use Download instead.');
      return;
    }
    try {
      await navigator.share({ files: [file], title: 'RQR code' });
    } catch {
      // The user closed the share sheet.
    }
  };

  const cellPx = result?.ok ? Math.max(2, Math.floor(320 / rqrPrintedSide(result.gridSize))) : 4;

  return (
    <>
      <PageHeader title='Create a code'>
        Type anything — the code updates as you go. Download it as a PNG to print or share.
      </PageHeader>
      <Container className='grid gap-8 py-10 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start'>
        <div>
          <label htmlFor='create-text' className='text-sm font-medium text-slate-700'>
            Message
          </label>
          <textarea
            id='create-text'
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setNotice('');
            }}
            rows={10}
            className='mt-2 block w-full resize-y rounded-xl border-0 px-4 py-3 font-mono text-sm text-slate-900 ring-1 ring-slate-300 ring-inset placeholder:text-slate-400 focus:ring-2 focus:ring-slate-900'
            placeholder='A link, a contact card, a note…'
          />
          <div className='mt-3 flex flex-wrap items-center gap-2'>
            <span className='text-xs font-medium text-slate-500'>Examples:</span>
            {PRESETS.filter((p) => p.id !== 'long').map((preset) => (
              <button
                key={preset.id}
                type='button'
                onClick={() => setText(preset.text)}
                className='rounded-full px-3 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-300 ring-inset hover:bg-slate-50'
              >
                {preset.label}
              </button>
            ))}
            <span className='ml-auto text-xs text-slate-500 tabular-nums'>
              {fmt(text.length)} characters
            </span>
          </div>
        </div>

        <Card className='h-fit p-6 lg:sticky lg:top-24 lg:row-span-2'>
          {!result ? (
            <p className='py-16 text-center text-slate-500'>Your code will appear here.</p>
          ) : !result.ok ? (
            <p className='py-16 text-center text-red-600' role='alert'>
              {result.error}. Try a shorter message.
            </p>
          ) : (
            <>
              <div className='flex justify-center'>
                <CodeCanvas
                  cells={result.grid}
                  quiet={QUIET_ZONE_CELLS}
                  cellPx={cellPx}
                  label='Your RQR code'
                  className='rounded-md ring-1 ring-slate-200'
                />
              </div>
              <dl className='mt-6 grid grid-cols-2 gap-4'>
                <Stat label='Size' value={`${result.gridSize}×${result.gridSize}`} hint='cells' />
                <Stat
                  label='Stored as'
                  value={PAYLOAD_MODE_NAMES[result.encoding].split(' (')[0]}
                  hint={`${fmt(result.dataBytes)} bytes`}
                />
                <Stat
                  label='Survives'
                  value={`~${Math.floor(result.recoverable * 100)}%`}
                  hint='damage'
                />
                <Stat
                  label='Data cells'
                  value={`${fmt(result.cellsUsed)} / ${fmt(result.cellsAvailable)}`}
                  hint='message / total'
                />
              </dl>
              <div className='mt-6 flex gap-3'>
                <Button onClick={() => void download()} className='flex-1'>
                  Download PNG
                </Button>
                {canShare && (
                  <Button variant='secondary' onClick={() => void share()}>
                    Share
                  </Button>
                )}
              </div>
              {notice && <p className='mt-3 text-sm text-slate-600'>{notice}</p>}
            </>
          )}
        </Card>
        <Card className='h-fit p-5 text-sm text-slate-600 lg:col-start-1'>
          <h2 className='font-semibold text-slate-900'>Printing tips</h2>
          <ul className='mt-2 list-disc space-y-1 pl-5'>
            <li>Print in colour, and keep the white margin around the code.</li>
            <li>Matte paper avoids glare; avoid stretching the image.</li>
            <li>
              Scan it back with the{' '}
              <Link to='/scan' className='font-medium text-blue-600 hover:text-blue-500'>
                RQR scanner
              </Link>{' '}
              to check before you print many.
            </li>
          </ul>
        </Card>
      </Container>
    </>
  );
}
