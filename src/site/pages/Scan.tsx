import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, Card, Container, PageHeader } from '../components/ui';
import { ResultStats } from '../components/ResultStats';
import QrLiveScanner from '../../pages/qr_live_scanner.ui';
import { decodeFromImageSource, type RqrDecodeResult } from '../../encoders/rqr/decoder';
import { asWebLink } from '../../encoders/rqr/scanLock';

type Tab = 'camera' | 'image';

export default function Scan() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'image' ? 'image' : 'camera';
  const select = (next: Tab) =>
    setParams(next === 'camera' ? {} : { tab: next }, { replace: true });

  return (
    <>
      <PageHeader title='Scan a code'>
        Point your camera at an RQR code, or open a photo or screenshot of one. Nothing leaves your
        device.
      </PageHeader>
      <Container className='py-8'>
        <div
          role='tablist'
          aria-label='Scan from'
          className='inline-flex rounded-lg bg-slate-100 p-1'
        >
          {(['camera', 'image'] as const).map((id) => (
            <button
              key={id}
              role='tab'
              type='button'
              aria-selected={tab === id}
              onClick={() => select(id)}
              className={`rounded-md px-4 py-1.5 text-sm font-medium transition-colors ${tab === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              {id === 'camera' ? 'Camera' : 'Image file'}
            </button>
          ))}
        </div>
        <div className='mt-6' role='tabpanel'>
          {tab === 'camera' ? <QrLiveScanner /> : <ImageScan />}
        </div>
      </Container>
    </>
  );
}

function ImageScan() {
  const [preview, setPreview] = useState('');
  const [result, setResult] = useState<RqrDecodeResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  const handle = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('That file isn’t an image.');
      return;
    }
    if (preview) URL.revokeObjectURL(preview);
    setPreview(URL.createObjectURL(file));
    setResult(null);
    setError('');
    setBusy(true);
    try {
      setResult(await decodeFromImageSource(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No RQR code found in this image.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className='grid gap-6 lg:grid-cols-2'>
      <label
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void handle(event.dataTransfer.files[0]);
        }}
        className={`flex min-h-72 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${dragging ? 'border-slate-900 bg-slate-50' : 'border-slate-300 hover:border-slate-400'}`}
      >
        <input
          type='file'
          accept='image/*'
          className='sr-only'
          onChange={(event) => void handle(event.target.files?.[0])}
        />
        {preview ? (
          <img
            src={preview}
            alt='Image being scanned'
            className='max-h-80 rounded-lg object-contain'
          />
        ) : (
          <>
            <span className='text-base font-semibold text-slate-900'>Drop an image here</span>
            <span className='mt-1 text-sm text-slate-500'>
              or click to choose a photo or screenshot
            </span>
          </>
        )}
      </label>
      <Card className='p-6'>
        {busy && <p className='text-slate-600'>Reading the code…</p>}
        {!busy && error && (
          <div role='alert'>
            <p className='font-semibold text-slate-900'>Couldn’t read a code</p>
            <p className='mt-1 text-sm text-slate-600'>{error}</p>
            <p className='mt-3 text-sm text-slate-600'>
              Tips: include the whole code with its white margin, avoid strong glare, and use a
              sharp, well-lit photo.
            </p>
          </div>
        )}
        {!busy && !error && !result && (
          <p className='text-slate-500'>The decoded message will appear here.</p>
        )}
        {result && <ScanResult result={result} />}
      </Card>
    </div>
  );
}

function ScanResult({ result }: { result: RqrDecodeResult }) {
  const [copied, setCopied] = useState(false);
  const link = asWebLink(result.text);
  return (
    <div>
      <p className='text-sm font-medium text-emerald-700'>Code read successfully</p>
      <p className='mt-3 max-h-64 overflow-auto rounded-lg bg-slate-50 p-4 font-mono text-sm break-words whitespace-pre-wrap text-slate-900 ring-1 ring-slate-200'>
        {result.text}
      </p>
      <div className='mt-4 flex flex-wrap gap-3'>
        <Button
          variant='secondary'
          onClick={() => {
            void navigator.clipboard.writeText(result.text).then(() => setCopied(true));
          }}
        >
          {copied ? 'Copied' : 'Copy text'}
        </Button>
        {link && (
          <a
            href={link}
            target='_blank'
            rel='noopener noreferrer'
            className='inline-flex items-center rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-700'
          >
            Open link
          </a>
        )}
      </div>
      <div className='mt-6'>
        <ResultStats result={result} />
      </div>
    </div>
  );
}
