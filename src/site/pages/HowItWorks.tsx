import { Anatomy } from '../components/Anatomy';
import { GITHUB_URL } from '../siteConfig';
import { ButtonLink, Card, Container, PageHeader, SectionHeading } from '../components/ui';

const WRITE = [
  {
    title: 'Pick the smallest encoding',
    text: 'Text is stored as plain UTF-8, or compressed with a built-in model for everyday text and links, or with its own Huffman table — whichever is smallest.',
  },
  {
    title: 'Add error correction',
    text: 'Reed-Solomon repair data fills at least a quarter of every block (and any spare space). Blocks are interleaved so damage is shared out.',
  },
  {
    title: 'Choose the grid',
    text: 'The smallest grid from 21×21 to 145×145 (steps of 4) that fits. Its size goes into the format information.',
  },
  {
    title: 'Draw',
    text: 'Each data cell takes one of 8 colours — red, green and blue fully on or off — carrying 3 bits.',
  },
];

const READ = [
  {
    title: 'Find the guides',
    text: 'The photo is turned into black and white by local brightness, and the finder patterns are found by their 1:1:3:1:1 stripes.',
  },
  {
    title: 'Undo the perspective',
    text: 'Finder edges and alignment patterns give a precise map from the code’s cells to the photo, correcting tilt and lens distortion.',
  },
  {
    title: 'Read the colours',
    text: 'Each cell is matched against the palette cells, measured in the same photo, then refined and corrected for blur from its neighbours.',
  },
  {
    title: 'Repair and decode',
    text: 'Reed-Solomon fixes damaged bytes, and the text is decompressed. A code that’s too damaged is reported, never guessed.',
  },
];

export default function HowItWorks() {
  return (
    <>
      <PageHeader title='How RQR works'>
        A tour of the format: what’s in a code, how it’s written, and how the scanner reads it back.
      </PageHeader>
      <Container className='py-12'>
        <SectionHeading eyebrow='Anatomy' title='What’s in a code'>
          Hover or tap each part to see where it lives in a real code.
        </SectionHeading>
        <div className='mt-10'>
          <Anatomy />
        </div>
      </Container>
      <div className='border-t border-slate-200 bg-slate-50'>
        <Container className='grid gap-8 py-16 lg:grid-cols-2'>
          <Steps title='Writing a code' steps={WRITE} />
          <Steps title='Reading a code' steps={READ} />
        </Container>
      </div>
      <Container className='py-16 text-center'>
        <h2 className='text-2xl font-bold tracking-tight text-slate-900'>Want the details?</h2>
        <p className='mx-auto mt-2 max-w-xl text-slate-600'>
          The full format and the encoder and decoder source are on GitHub.
        </p>
        <div className='mt-6 flex flex-wrap justify-center gap-3'>
          <a
            href={GITHUB_URL}
            target='_blank'
            rel='noopener noreferrer'
            className='rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-700'
          >
            View on GitHub
          </a>
          <ButtonLink to='/compare' variant='secondary'>
            Compare with QR
          </ButtonLink>
        </div>
      </Container>
    </>
  );
}

function Steps({ title, steps }: { title: string; steps: Array<{ title: string; text: string }> }) {
  return (
    <Card className='p-6'>
      <h2 className='text-lg font-semibold text-slate-900'>{title}</h2>
      <ol className='mt-4 space-y-4'>
        {steps.map((step, i) => (
          <li key={step.title} className='flex gap-4'>
            <span className='inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white'>
              {i + 1}
            </span>
            <div>
              <h3 className='text-sm font-semibold text-slate-900'>{step.title}</h3>
              <p className='mt-1 text-sm text-slate-600'>{step.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}
