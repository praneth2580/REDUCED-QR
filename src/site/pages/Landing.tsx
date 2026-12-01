import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { CapacityChart } from '../components/CapacityChart';
import { CodeCanvas } from '../components/CodeCanvas';
import { ComparisonPanel } from '../components/ComparisonPanel';
import { ButtonLink, Card, Container, Eyebrow, SectionHeading } from '../components/ui';
import {
  QR_LEVEL,
  QR_QUIET_ZONE,
  capacityCurve,
  makeQr,
  makeRqr,
  qrCells,
  qrPrintedSide,
  rqrPrintedSide,
} from '../compare';
import { QR_BYTE_CAPACITY } from '../qrCapacity';
import { LONG_SAMPLE, SAMPLES } from '../samples';
import { QUIET_ZONE_CELLS } from '../../encoders/rqr/render';
import { chooseGridSize } from '../../encoders/rqr/encoder';
import { encodePayload } from '../../encoders/rqr/payload';

const fmt = (n: number) => n.toLocaleString('en-US');

/** Longest prefix of the English sample that still fits in the largest RQR code. */
function rqrMaxChars(): number {
  let lo = 1;
  let hi = LONG_SAMPLE.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (chooseGridSize(encodePayload(LONG_SAMPLE.slice(0, mid)).bytes.length)) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const STEPS = [
  {
    title: 'Compress',
    text: 'Your text is stored in its smallest form: as-is, or compressed with a built-in model for everyday text and links.',
  },
  {
    title: 'Protect',
    text: 'Reed-Solomon error correction adds repair data, spread across the code so one smudge can’t ruin it.',
  },
  {
    title: 'Colour',
    text: 'Every cell takes one of 8 colours — 3 bits instead of QR’s 1 — around black-and-white guide patterns.',
  },
  {
    title: 'Scan',
    text: 'The scanner finds the guides, corrects tilt and lighting, reads each colour and repairs any damage.',
  },
];

const FAQ = [
  {
    q: 'Can my phone’s camera app read RQR codes?',
    a: 'Not yet. Camera apps only read standard formats like QR. Open the RQR scanner on this site instead — it works in any modern mobile browser, with no app to install.',
  },
  {
    q: 'Do I need a colour printer?',
    a: 'Yes. RQR stores data in colour, so print it in colour or show it on a screen. Keep the white margin around the code.',
  },
  {
    q: 'Is anything uploaded?',
    a: 'No. Codes are created and read entirely in your browser. Nothing you type or scan leaves your device.',
  },
  {
    q: 'How much can one code hold?',
    a: 'Codes range from 21×21 to 145×145 cells. The largest holds roughly ten thousand characters of English text — over four times the largest QR Code.',
  },
  {
    q: 'What if part of the code is damaged?',
    a: 'Every code keeps at least a quarter of its space for repair data. Scratches, glare spots or a folded corner are repaired automatically, up to that limit.',
  },
  {
    q: 'Is RQR compatible with QR Code or JAB Code?',
    a: 'No — RQR is its own format. It borrows QR’s guide patterns and error correction, and uses colour for the data.',
  },
];

export default function Landing() {
  const hero = useMemo(() => {
    const rqr = makeRqr(SAMPLES.contact);
    const qr = makeQr(SAMPLES.contact);
    if (!rqr.ok || !qr.ok) return null;
    const cellPx = Math.floor(260 / qrPrintedSide(qr.size));
    const ratio = qrPrintedSide(qr.size) ** 2 / rqrPrintedSide(rqr.gridSize) ** 2;
    return { rqr, qr, cellPx, ratio };
  }, []);
  const curve = useMemo(() => capacityCurve(LONG_SAMPLE, 10000), []);
  const maxChars = useMemo(() => rqrMaxChars(), []);
  const qrMax = QR_BYTE_CAPACITY[QR_LEVEL][39];

  const scrollToCompare = () =>
    document.getElementById('compare')?.scrollIntoView({ behavior: 'smooth' });

  return (
    <>
      <section className='relative overflow-hidden'>
        <div
          aria-hidden='true'
          className='pointer-events-none absolute inset-x-0 -top-40 -z-10 flex justify-center blur-3xl'
        >
          <div className='aspect-[2/1] w-[60rem] bg-gradient-to-tr from-rqr-cyan/25 via-rqr-magenta/20 to-rqr-yellow/25 opacity-70' />
        </div>
        <Container className='grid items-center gap-12 py-16 sm:py-24 lg:grid-cols-2'>
          <div>
            <Eyebrow>Colour 2D codes</Eyebrow>
            <h1 className='mt-3 text-4xl font-extrabold tracking-tight text-slate-900 sm:text-6xl'>
              Same message. A fraction of the space.
            </h1>
            <p className='mt-6 text-lg text-slate-600'>
              RQR is a colour code: each cell is one of eight colours, so it carries three bits
              where a QR Code carries one. Links, contact cards and whole paragraphs fit in far
              smaller codes — created and scanned right in your browser.
            </p>
            <div className='mt-8 flex flex-wrap gap-3'>
              <ButtonLink to='/create'>Create a code</ButtonLink>
              <ButtonLink to='/scan' variant='secondary'>
                Scan a code
              </ButtonLink>
              <button
                type='button'
                onClick={scrollToCompare}
                className='px-2 py-2.5 text-sm font-semibold text-slate-700 hover:text-slate-900'
              >
                See it next to QR ↓
              </button>
            </div>
          </div>
          {hero && (
            <Card className='p-6'>
              <p className='text-sm font-medium text-slate-500'>
                The same contact card, encoded both ways
              </p>
              <div className='mt-4 flex flex-wrap items-end justify-center gap-6'>
                <figure className='flex flex-col items-center gap-2'>
                  <CodeCanvas
                    cells={hero.rqr.grid}
                    quiet={QUIET_ZONE_CELLS}
                    cellPx={hero.cellPx}
                    label='Contact card as an RQR code'
                  />
                  <figcaption className='text-sm font-semibold text-slate-900'>RQR</figcaption>
                </figure>
                <figure className='flex flex-col items-center gap-2'>
                  <CodeCanvas
                    cells={qrCells(hero.qr.matrix)}
                    quiet={QR_QUIET_ZONE}
                    cellPx={hero.cellPx}
                    label='Contact card as a QR code'
                  />
                  <figcaption className='text-sm font-semibold text-slate-700'>QR Code</figcaption>
                </figure>
              </div>
              <p className='mt-4 text-center text-sm text-slate-600'>
                Printed at the same cell size, the QR Code needs{' '}
                <strong className='text-slate-900'>{hero.ratio.toFixed(1)}×</strong> the area.
              </p>
            </Card>
          )}
        </Container>
      </section>

      <section className='border-y border-slate-200 bg-slate-50'>
        <Container className='py-10'>
          <dl className='grid grid-cols-2 gap-8 text-center lg:grid-cols-4'>
            <Highlight value='3 bits' label='per cell' detail='QR Code: 1 bit' />
            <Highlight
              value={`~${fmt(Math.floor(maxChars / 100) * 100)}`}
              label='characters per code'
              detail={`QR Code: ${fmt(qrMax)} bytes`}
            />
            <Highlight value='25%+' label='kept for repair data' detail='Reed-Solomon, like QR' />
            <Highlight
              value='0 uploads'
              label='runs in your browser'
              detail='Create and scan offline'
            />
          </dl>
        </Container>
      </section>

      <section className='py-20 sm:py-24'>
        <Container>
          <SectionHeading eyebrow='How it works' title='From text to colour and back'>
            Four steps turn a message into an RQR code — and the scanner runs them in reverse.
          </SectionHeading>
          <ol className='mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4'>
            {STEPS.map((step, i) => (
              <li key={step.title}>
                <Card className='h-full p-6'>
                  <span className='inline-flex size-8 items-center justify-center rounded-full bg-slate-900 text-sm font-bold text-white'>
                    {i + 1}
                  </span>
                  <h3 className='mt-4 text-base font-semibold text-slate-900'>{step.title}</h3>
                  <p className='mt-2 text-sm text-slate-600'>{step.text}</p>
                </Card>
              </li>
            ))}
          </ol>
          <p className='mt-8 text-center'>
            <Link
              to='/how-it-works'
              className='text-sm font-semibold text-blue-600 hover:text-blue-500'
            >
              Explore the anatomy of a code →
            </Link>
          </p>
        </Container>
      </section>

      <section
        id='compare'
        className='scroll-mt-20 border-t border-slate-200 bg-slate-50 py-20 sm:py-24'
      >
        <Container>
          <SectionHeading eyebrow='Live comparison' title='RQR next to QR, with your own message'>
            Both codes are generated in your browser and drawn at the same cell size, so the
            difference you see is the real one.
          </SectionHeading>
          <div className='mt-12'>
            <ComparisonPanel initialText={SAMPLES.url} />
          </div>
          <Card className='mt-8 p-6'>
            <h3 className='text-base font-semibold text-slate-900'>
              How size grows with the message
            </h3>
            <p className='mt-1 text-sm text-slate-600'>
              QR Codes grow fast and stop at {fmt(qrMax)} bytes; RQR keeps going.
            </p>
            <div className='mt-6'>
              <CapacityChart curve={curve} />
            </div>
          </Card>
        </Container>
      </section>

      <section className='py-20 sm:py-24'>
        <Container>
          <SectionHeading
            eyebrow='Choosing a format'
            title='When RQR fits — and when QR is better'
          />
          <div className='mt-12 grid gap-6 md:grid-cols-2'>
            <Card className='p-6'>
              <h3 className='text-lg font-semibold text-slate-900'>Choose RQR when</h3>
              <ul className='mt-4 space-y-3 text-sm text-slate-600'>
                <Check>
                  You need to fit a lot in a small space — contact cards, long links, notes,
                  configuration.
                </Check>
                <Check>The message is longer than a QR Code can hold at all.</Check>
                <Check>The code is printed in colour or shown on a screen.</Check>
                <Check>People scan it with the RQR scanner (any modern mobile browser).</Check>
              </ul>
            </Card>
            <Card className='p-6'>
              <h3 className='text-lg font-semibold text-slate-900'>Stick with QR when</h3>
              <ul className='mt-4 space-y-3 text-sm text-slate-600'>
                <Check muted>
                  Anyone must be able to scan it with their phone’s built-in camera app.
                </Check>
                <Check muted>
                  It will be printed in black and white, or on thermal or laser printers.
                </Check>
                <Check muted>The message is short and size doesn’t matter.</Check>
              </ul>
            </Card>
          </div>
        </Container>
      </section>

      <section className='border-t border-slate-200 bg-slate-50 py-20 sm:py-24'>
        <Container className='max-w-3xl'>
          <SectionHeading eyebrow='FAQ' title='Questions, answered' />
          <div className='mt-10 divide-y divide-slate-200 rounded-2xl bg-white ring-1 ring-slate-200'>
            {FAQ.map((item) => (
              <details key={item.q} className='group px-6 py-4'>
                <summary className='flex cursor-pointer list-none items-center justify-between gap-4 text-base font-semibold text-slate-900'>
                  {item.q}
                  <span
                    className='text-slate-400 transition-transform group-open:rotate-45'
                    aria-hidden='true'
                  >
                    +
                  </span>
                </summary>
                <p className='mt-2 text-sm text-slate-600'>{item.a}</p>
              </details>
            ))}
          </div>
        </Container>
      </section>

      <section className='py-20'>
        <Container>
          <div className='rounded-3xl bg-slate-900 px-6 py-14 text-center sm:px-12'>
            <h2 className='text-3xl font-bold tracking-tight text-white'>
              Make your first RQR code
            </h2>
            <p className='mx-auto mt-3 max-w-xl text-slate-300'>
              Type a message, download the code, and scan it back — it takes a few seconds.
            </p>
            <div className='mt-8 flex flex-wrap justify-center gap-3'>
              <Link
                to='/create'
                className='rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 hover:bg-slate-100'
              >
                Create a code
              </Link>
              <Link
                to='/scan'
                className='rounded-lg px-4 py-2.5 text-sm font-semibold text-white ring-1 ring-white/30 ring-inset hover:bg-white/10'
              >
                Open the scanner
              </Link>
            </div>
          </div>
        </Container>
      </section>
    </>
  );
}

function Highlight({ value, label, detail }: { value: string; label: string; detail: string }) {
  return (
    <div>
      <dt className='sr-only'>{label}</dt>
      <dd className='text-3xl font-extrabold tracking-tight text-slate-900 tabular-nums'>
        {value}
      </dd>
      <dd className='mt-1 text-sm font-medium text-slate-700'>{label}</dd>
      <dd className='text-xs text-slate-500'>{detail}</dd>
    </div>
  );
}

function Check({ children, muted = false }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <li className='flex gap-3'>
      <svg
        viewBox='0 0 20 20'
        className={`mt-0.5 size-5 shrink-0 ${muted ? 'text-slate-400' : 'text-emerald-600'}`}
        fill='currentColor'
        aria-hidden='true'
      >
        <path
          fillRule='evenodd'
          d='M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z'
          clipRule='evenodd'
        />
      </svg>
      <span>{children}</span>
    </li>
  );
}
