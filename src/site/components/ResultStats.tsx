import { Stat } from './ui';
import type { RqrDecodeResult } from '../../encoders/rqr/decoder';
import { PAYLOAD_MODE_NAMES } from '../../encoders/rqr/payload';

/** Facts about a decoded code, shown under a scan result. */
export function ResultStats({ result }: { result: RqrDecodeResult }) {
  return (
    <dl className='grid grid-cols-3 gap-4'>
      <Stat label='Size' value={`${result.gridSize}×${result.gridSize}`} />
      <Stat label='Stored as' value={PAYLOAD_MODE_NAMES[result.encoding].split(' (')[0]} />
      <Stat
        label='Repaired'
        value={`${result.corrected} B`}
        hint={`of ~${Math.floor(result.recoverable * 100)}% possible`}
      />
    </dl>
  );
}
