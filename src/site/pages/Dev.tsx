import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CodeCanvas } from '../components/CodeCanvas';
import { Button, Card, Container } from '../components/ui';
import { PRESETS, SAMPLES } from '../samples';
import { CONDITIONS } from '../../dev/cameraSim';
import type { LabJob, LabResult } from '../../dev/lab.protocol';
import { PROTECTION_LEVELS, variantById, variantsFor, type Variant } from '../../dev/variants';
import { decodeFromImageData, inspectFrame } from '../../encoders/rqr/decoder';
import { decodeFromImageDataV4 } from '../../encoders/rqr/v4/codec';
import { createDevScanClient } from '../../dev/devScanClient';
import QrLiveScanner from '../../pages/qr_live_scanner.ui';
import { PAYLOAD_MODE_NAMES_V4 } from '../../encoders/rqr/v4/payload4';

const pct = (n: number) => `${(n * 100).toFixed(n < 0.1 ? 1 : 0)}%`;
const fmt = (n: number) => n.toLocaleString('en-US');

/** Hidden developer workbench for RQR v4 experiments. Reached from the footer version text. */
export default function Dev() {
  const [text, setText] = useState(SAMPLES.paragraph);
  const [protection, setProtection] = useState(0);
  const variants = useMemo(() => variantsFor(protection), [protection]);
  return (
    <>
      <div className='border-b border-amber-200 bg-amber-50'>
        <Container className='py-8'>
          <p className='text-xs font-semibold tracking-wide text-amber-700 uppercase'>
            Hidden developer page
          </p>
          <h1 className='mt-1 text-3xl font-bold tracking-tight text-slate-900'>v4 workbench</h1>
          <p className='mt-2 max-w-3xl text-slate-600'>
            Compare the live v3 format with v4 palette experiments (8, 16 and 64 colours): how much
            smaller the codes get, and how they hold up under simulated camera conditions and in
            your own photos. Nothing here affects the public site.
          </p>
        </Container>
      </div>
      <Container className='space-y-10 py-10'>
        <Card className='flex flex-wrap items-center gap-4 p-4'>
          <span className='text-sm font-semibold text-slate-900'>v4 protection</span>
          <div
            role='radiogroup'
            aria-label='v4 protection level'
            className='inline-flex rounded-lg bg-slate-100 p-1'
          >
            {PROTECTION_LEVELS.map((level, i) => (
              <button
                key={level.name}
                type='button'
                role='radio'
                aria-checked={protection === i}
                onClick={() => setProtection(i)}
                className={`rounded-md px-3 py-1 text-sm ${protection === i ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
              >
                {level.name} · {Math.round(level.parity * 100)}%
              </button>
            ))}
          </div>
          <span className='text-xs text-slate-500'>
            Minimum share of each block kept for repair. The encoder raises it when the grid has
            room. v3 is fixed at 25%.
          </span>
        </Card>
        <Density text={text} onText={setText} variants={variants} />
        <CameraLab text={text} variants={variants} />
        <LiveScanner />
        <Photos />
      </Container>
    </>
  );
}

// ---------- density ----------

function Density({
  text,
  onText,
  variants,
}: {
  text: string;
  onText: (t: string) => void;
  variants: Variant[];
}) {
  const encoded = useMemo(
    () =>
      variants.map((variant) => {
        if (!text) return { variant, result: null, error: 'Empty message' };
        try {
          const result = variant.encode(text);
          let roundTrip = false;
          try {
            roundTrip = variant.decodeGrid(result.grid) === text;
          } catch {
            roundTrip = false;
          }
          return { variant, result, roundTrip };
        } catch (error) {
          return {
            variant,
            result: null,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }),
    [text, variants]
  );
  const baseline = encoded[0].result;
  const maxSide = Math.max(...encoded.map((e) => (e.result ? e.result.gridSize + 4 : 0)));
  const cellPx = Math.max(1, Math.floor(220 / Math.max(1, maxSide)));

  return (
    <section>
      <h2 className='text-xl font-semibold text-slate-900'>1. Density</h2>
      <p className='mt-1 text-sm text-slate-600'>
        The same message in each format, drawn at the same cell size.
      </p>
      <Card className='mt-4 p-5'>
        <textarea
          value={text}
          onChange={(event) => onText(event.target.value)}
          rows={3}
          aria-label='Message'
          className='block w-full rounded-lg border-0 px-3 py-2 font-mono text-sm ring-1 ring-slate-300 ring-inset focus:ring-2 focus:ring-slate-900'
        />
        <div className='mt-3 flex flex-wrap items-center gap-2'>
          {PRESETS.map((preset) => (
            <button
              key={preset.id}
              type='button'
              onClick={() => onText(preset.text)}
              className='rounded-full px-3 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-300 ring-inset hover:bg-slate-50'
            >
              {preset.label}
            </button>
          ))}
          <span className='text-xs text-slate-500'>{fmt(text.length)} characters</span>
        </div>
      </Card>
      <div className='mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4'>
        {encoded.map(({ variant, result, error, roundTrip }) => (
          <Card key={variant.id} className='p-4'>
            <p className='text-sm font-semibold text-slate-900'>{variant.label}</p>
            {result ? (
              <>
                <div className='mt-3 flex min-h-[140px] items-end justify-center'>
                  <CodeCanvas
                    cells={result.grid}
                    quiet={2}
                    cellPx={cellPx}
                    label={`${variant.label} code`}
                  />
                </div>
                <dl className='mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-600'>
                  <dt>Grid</dt>
                  <dd className='text-right font-medium text-slate-900 tabular-nums'>
                    {result.gridSize}×{result.gridSize}
                  </dd>
                  <dt>Bits / cell</dt>
                  <dd className='text-right font-medium text-slate-900'>{result.bitsPerCell}</dd>
                  <dt>Area vs v3</dt>
                  <dd className='text-right font-medium text-slate-900 tabular-nums'>
                    {baseline
                      ? pct((result.gridSize + 4) ** 2 / (baseline.gridSize + 4) ** 2)
                      : '—'}
                  </dd>
                  <dt>Payload</dt>
                  <dd className='text-right tabular-nums'>
                    {fmt(result.dataBytes)} B ·{' '}
                    {PAYLOAD_MODE_NAMES_V4[result.encoding]?.split(' (')[0] ?? '?'}
                  </dd>
                  <dt>Survives</dt>
                  <dd className='text-right tabular-nums'>
                    ~{Math.floor(result.recoverable * 100)}%
                    {result.level !== null ? ` · ${PROTECTION_LEVELS[result.level].name}` : ''}
                  </dd>
                  <dt>Grid round trip</dt>
                  <dd
                    className={`text-right font-medium ${roundTrip ? 'text-emerald-700' : 'text-red-700'}`}
                  >
                    {roundTrip ? '✓ ok' : '✗ failed'}
                  </dd>
                </dl>
              </>
            ) : (
              <p className='mt-3 text-sm text-red-700'>{error}</p>
            )}
          </Card>
        ))}
      </div>
    </section>
  );
}

// ---------- camera lab ----------

type Cell = LabResult & { key: string };

function CameraLab({ text, variants: all }: { text: string; variants: Variant[] }) {
  const [set, setSet] = useState<'standard' | 'hard' | 'all'>('standard');
  const [frame, setFrame] = useState(640);
  // Keyed without the protection suffix, so ticks survive a protection change.
  const baseId = (id: string) => id.replace(/-p\d$/, '');
  const [enabled, setEnabled] = useState<Record<string, boolean>>({
    v3: true,
    'v4-8-3f': true,
    'v4-8-2f': true,
    'v4-16-3f': true,
    'v4-16-2f': true,
  });
  const [results, setResults] = useState<Record<string, Cell>>({});
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [selected, setSelected] = useState<string | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const pending = useRef(new Map<number, (r: LabResult) => void>());
  const stopRef = useRef(false);
  const nextId = useRef(1);

  useEffect(() => () => workerRef.current?.terminate(), []);

  const worker = useCallback(() => {
    if (!workerRef.current) {
      workerRef.current = new Worker(new URL('../../dev/lab.worker.ts', import.meta.url), {
        type: 'module',
      });
      workerRef.current.onmessage = (event: MessageEvent<LabResult>) => {
        pending.current.get(event.data.id)?.(event.data);
        pending.current.delete(event.data.id);
      };
    }
    return workerRef.current;
  }, []);

  const conditionIndexes = CONDITIONS.map((c, i) => ({ c, i })).filter(
    ({ c }) => set === 'all' || c.set === set
  );
  const variants = all.filter((v) => enabled[baseId(v.id)]);

  const run = async () => {
    if (!text) return;
    stopRef.current = false;
    setRunning(true);
    setResults({});
    setSelected(null);
    const jobs = conditionIndexes.flatMap(({ i }) =>
      variants.map((v) => ({ condition: i, variant: v.id }))
    );
    setProgress({ done: 0, total: jobs.length });
    for (const [n, job] of jobs.entries()) {
      if (stopRef.current) break;
      const id = nextId.current++;
      const message: LabJob = { id, variant: job.variant, text, condition: job.condition, frame };
      const result = await new Promise<LabResult>((resolve) => {
        pending.current.set(id, resolve);
        worker().postMessage(message);
      });
      const key = `${job.condition}|${job.variant}`;
      setResults((current) => ({ ...current, [key]: { ...result, key } }));
      setProgress({ done: n + 1, total: jobs.length });
    }
    setRunning(false);
  };

  const summary = variants.map((v) => {
    const cells = conditionIndexes.map(({ i }) => results[`${i}|${v.id}`]).filter(Boolean);
    const errors = cells
      .map((c) => c.cellErrorRate)
      .filter((e): e is number => e !== null)
      .sort((a, b) => a - b);
    return {
      id: v.id,
      passed: cells.filter((c) => c.ok).length,
      total: cells.length,
      median: errors.length ? errors[Math.floor(errors.length / 2)] : null,
    };
  });
  const selectedCell = selected ? results[selected] : null;

  return (
    <section>
      <h2 className='text-xl font-semibold text-slate-900'>2. Camera lab</h2>
      <p className='mt-1 text-sm text-slate-600'>
        Renders the message in each format, films it with a simulated camera, and decodes it. Cell
        error is the share of data cells read as the wrong colour before error correction — the
        number that decides whether more colours are worth it.
      </p>
      <Card className='mt-4 p-5'>
        <div className='flex flex-wrap items-end gap-6'>
          <fieldset>
            <legend className='text-xs font-medium text-slate-500'>Formats</legend>
            <div className='mt-1 flex flex-wrap gap-3'>
              {all.map((v) => (
                <label key={v.id} className='flex items-center gap-1.5 text-sm text-slate-700'>
                  <input
                    type='checkbox'
                    checked={!!enabled[baseId(v.id)]}
                    disabled={running}
                    onChange={(event) =>
                      setEnabled((e) => ({ ...e, [baseId(v.id)]: event.target.checked }))
                    }
                  />
                  {v.label}
                </label>
              ))}
            </div>
          </fieldset>
          <label className='text-sm text-slate-700'>
            <span className='block text-xs font-medium text-slate-500'>Conditions</span>
            <select
              value={set}
              disabled={running}
              onChange={(e) => setSet(e.target.value as typeof set)}
              className='mt-1 rounded-md px-2 py-1 ring-1 ring-slate-300'
            >
              <option value='standard'>
                Standard ({CONDITIONS.filter((c) => c.set === 'standard').length})
              </option>
              <option value='hard'>
                Hard ({CONDITIONS.filter((c) => c.set === 'hard').length})
              </option>
              <option value='all'>All ({CONDITIONS.length})</option>
            </select>
          </label>
          <label className='text-sm text-slate-700'>
            <span className='block text-xs font-medium text-slate-500'>Camera frame</span>
            <select
              value={frame}
              disabled={running}
              onChange={(e) => setFrame(Number(e.target.value))}
              className='mt-1 rounded-md px-2 py-1 ring-1 ring-slate-300'
            >
              <option value={640}>640 px (fast)</option>
              <option value={1024}>1024 px (like the live scanner)</option>
            </select>
          </label>
          {running ? (
            <Button variant='secondary' onClick={() => (stopRef.current = true)}>
              Stop
            </Button>
          ) : (
            <Button onClick={() => void run()} disabled={!variants.length || !text}>
              Run {conditionIndexes.length * variants.length} tests
            </Button>
          )}
          {progress.total > 0 && (
            <span className='text-sm text-slate-600 tabular-nums'>
              {progress.done}/{progress.total}
            </span>
          )}
        </div>
      </Card>

      {progress.total > 0 && (
        <div className='mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]'>
          <Card className='overflow-x-auto'>
            <table className='w-full text-left text-sm'>
              <thead className='bg-slate-50 text-xs text-slate-600'>
                <tr>
                  <th className='px-3 py-2 font-medium'>Condition</th>
                  {variants.map((v) => (
                    <th key={v.id} className='px-3 py-2 font-medium'>
                      {v.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className='border-t border-slate-200 bg-slate-50 font-semibold text-slate-900'>
                  <td className='px-3 py-2'>Passed · median cell error</td>
                  {summary.map((s) => (
                    <td key={s.id} className='px-3 py-2 tabular-nums'>
                      {s.passed}/{s.total} · {s.median === null ? '—' : pct(s.median)}
                    </td>
                  ))}
                </tr>
                {conditionIndexes.map(({ c, i }) => (
                  <tr key={i} className='border-t border-slate-100'>
                    <td className='px-3 py-1.5 text-slate-700'>{c.name}</td>
                    {variants.map((v) => {
                      const key = `${i}|${v.id}`;
                      const cell = results[key];
                      return (
                        <td key={v.id} className='px-3 py-1.5'>
                          {cell ? (
                            <button
                              type='button'
                              onClick={() => setSelected(key)}
                              className={`rounded px-1.5 py-0.5 text-xs tabular-nums ring-1 ring-inset ${selected === key ? 'ring-slate-900' : 'ring-transparent'} ${cell.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}
                            >
                              {cell.ok ? '✓' : '✗'}{' '}
                              {cell.cellErrorRate === null ? 'no fix' : pct(cell.cellErrorRate)}
                              {cell.ok && cell.corrected ? ` · ${cell.corrected}B` : ''} ·{' '}
                              {Math.round(cell.ms)}ms
                            </button>
                          ) : (
                            <span className='text-xs text-slate-400'>…</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card className='h-fit p-4 lg:sticky lg:top-24'>
            {selectedCell ? (
              <FramePreview cell={selectedCell} />
            ) : (
              <p className='text-sm text-slate-500'>
                Click a result to see the simulated camera frame.
              </p>
            )}
          </Card>
        </div>
      )}
    </section>
  );
}

function FramePreview({ cell }: { cell: Cell }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const { width, height, buffer } = cell.preview;
    canvas.width = width;
    canvas.height = height;
    canvas
      .getContext('2d')
      ?.putImageData(new ImageData(new Uint8ClampedArray(buffer.slice(0)), width, height), 0, 0);
  }, [cell]);
  const [condition, variant] = cell.key.split('|');
  return (
    <div>
      <p className='text-sm font-semibold text-slate-900'>{CONDITIONS[Number(condition)].name}</p>
      <p className='text-xs text-slate-500'>{variantById(variant).label}</p>
      <canvas ref={ref} className='mt-3 w-full rounded-md ring-1 ring-slate-200' />
      <p className={`mt-2 text-sm ${cell.ok ? 'text-emerald-700' : 'text-red-700'}`}>
        {cell.ok ? 'Decoded correctly' : cell.error}
      </p>
    </div>
  );
}

// ---------- live scanner ----------

function LiveScanner() {
  return (
    <section>
      <h2 className='text-xl font-semibold text-slate-900'>3. Live scanner</h2>
      <p className='mt-1 text-sm text-slate-600'>
        Reads every format — v3 and v4 with 8, 16 or 64 colours — and says which one it found. Show
        a code from the Density section on another screen (or print it) and point the camera at it.
        The debug log shows every frame&apos;s outcome.
      </p>
      <Card className='mt-4 p-5'>
        <QrLiveScanner createClient={createDevScanClient} autoStart={false} debugOpen />
      </Card>
    </section>
  );
}

// ---------- real photos ----------

type PhotoResult = {
  name: string;
  preview: string;
  inspection: ReturnType<typeof inspectFrame>;
  decoders: Array<{ label: string; ok: boolean; detail: string; ms: number }>;
};

async function loadImageData(file: File, maxSide = 1600): Promise<ImageData> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function Photos() {
  const [items, setItems] = useState<PhotoResult[]>([]);
  const [busy, setBusy] = useState(false);

  const handle = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    const next: PhotoResult[] = [];
    for (const file of Array.from(files)) {
      const image = await loadImageData(file);
      const decoders: PhotoResult['decoders'] = [];
      for (const [label, decode] of [
        ['v3 decoder', (img: ImageData) => decodeFromImageData(img)],
        ['v4 decoder', (img: ImageData) => decodeFromImageDataV4(img)],
      ] as const) {
        const started = performance.now();
        try {
          const result = decode(image);
          decoders.push({
            label,
            ok: true,
            detail: `${result.gridSize}×${result.gridSize}, repaired ${result.corrected} B: “${result.text.slice(0, 80)}${result.text.length > 80 ? '…' : ''}”`,
            ms: performance.now() - started,
          });
        } catch (error) {
          decoders.push({
            label,
            ok: false,
            detail: error instanceof Error ? error.message : String(error),
            ms: performance.now() - started,
          });
        }
      }
      next.push({
        name: file.name,
        preview: URL.createObjectURL(file),
        inspection: inspectFrame(image),
        decoders,
      });
    }
    setItems((current) => [...next, ...current]);
    setBusy(false);
  };

  return (
    <section>
      <h2 className='text-xl font-semibold text-slate-900'>4. Real photos</h2>
      <p className='mt-1 text-sm text-slate-600'>
        Photograph printed or on-screen codes with a real phone and drop the photos here. Both
        decoders run on each photo, with detection diagnostics. Photos stay on this device.
      </p>
      <label className='mt-4 flex cursor-pointer items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 p-6 text-sm text-slate-600 hover:border-slate-400'>
        <input
          type='file'
          accept='image/*'
          multiple
          className='sr-only'
          onChange={(event) => void handle(event.target.files)}
        />
        {busy ? 'Decoding…' : 'Choose photos (several at once is fine)'}
      </label>
      <div className='mt-4 space-y-3'>
        {items.map((item) => (
          <Card key={item.preview} className='flex gap-4 p-4'>
            <img
              src={item.preview}
              alt=''
              className='size-24 shrink-0 rounded-md object-cover ring-1 ring-slate-200'
            />
            <div className='min-w-0 text-sm'>
              <p className='font-semibold text-slate-900'>{item.name}</p>
              <p className='text-xs text-slate-500'>
                Finder patterns {item.inspection.finders} · candidate codes{' '}
                {item.inspection.triples}
                {item.inspection.estimatedSize
                  ? ` · about ${item.inspection.estimatedSize}×${item.inspection.estimatedSize}`
                  : ''}
              </p>
              <ul className='mt-2 space-y-1'>
                {item.decoders.map((d) => (
                  <li key={d.label} className={d.ok ? 'text-emerald-800' : 'text-red-800'}>
                    <span className='font-medium'>
                      {d.ok ? '✓' : '✗'} {d.label}
                    </span>{' '}
                    <span className='text-slate-600'>({Math.round(d.ms)} ms)</span> —{' '}
                    <span className='break-words'>{d.detail}</span>
                  </li>
                ))}
              </ul>
            </div>
          </Card>
        ))}
      </div>
      <p className='mt-8 text-xs text-slate-500'>
        <Link to='/' className='hover:text-slate-700'>
          ← Back to the site
        </Link>
      </p>
    </section>
  );
}
