import { useMemo } from 'react';
import { CapacityChart } from '../components/CapacityChart';
import { ComparisonPanel } from '../components/ComparisonPanel';
import { Card, Container, PageHeader } from '../components/ui';
import { capacityCurve } from '../compare';
import { LONG_SAMPLE, SAMPLES } from '../samples';

export default function Compare() {
  const curve = useMemo(() => capacityCurve(LONG_SAMPLE, 10000), []);
  return (
    <>
      <PageHeader title='RQR vs QR, live'>
        Type a message and see both codes side by side, drawn at the same cell size. The QR Code is
        a real one made by a standard encoder.
      </PageHeader>
      <Container className='space-y-8 py-10'>
        <ComparisonPanel initialText={SAMPLES.contact} maxPx={380} />
        <Card className='p-6'>
          <h2 className='text-base font-semibold text-slate-900'>
            How size grows with the message
          </h2>
          <p className='mt-1 text-sm text-slate-600'>Hover or tap the chart to read exact sizes.</p>
          <div className='mt-6'>
            <CapacityChart curve={curve} />
          </div>
        </Card>
        <Card className='p-6 text-sm text-slate-600'>
          <h2 className='text-base font-semibold text-slate-900'>How this comparison is made</h2>
          <ul className='mt-3 list-disc space-y-2 pl-5'>
            <li>
              QR Codes are generated in byte mode at error-correction level M (about 15% recovery)
              with the standard 4-cell margin.
            </li>
            <li>
              RQR codes keep at least 25% of every error-correction block for repair data and use a
              2-cell margin.
            </li>
            <li>
              “Printed size” counts cells per side, margins included — what you actually print at a
              given cell size.
            </li>
            <li>
              RQR compresses text when that helps, so ordinary text and links shrink further; random
              data does not.
            </li>
            <li>
              The trade-off: QR is readable by every phone camera and prints in black and white. RQR
              needs colour and the RQR scanner.
            </li>
          </ul>
        </Card>
      </Container>
    </>
  );
}
