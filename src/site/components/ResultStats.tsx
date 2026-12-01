import { Stat } from './ui';
import { PAYLOAD_MODE_NAMES } from '../../encoders/rqr/payload';

type Decoded = { gridSize: number; encoding: number; corrected: number; recoverable: number };

/** Payload mode names; mode 3 (dictionary) only comes from the experimental v4 decoder. */
const modeName = (mode: number) => (PAYLOAD_MODE_NAMES as readonly string[])[mode] ?? (mode === 3 ? 'compressed (dictionary)' : 'unknown');

/** Facts about a decoded code, shown under a scan result. */
export function ResultStats({ result }: { result: Decoded }) {
  return (
    <dl className='grid grid-cols-3 gap-4'>
      <Stat label='Size' value={`${result.gridSize}×${result.gridSize}`} />
      <Stat label='Stored as' value={modeName(result.encoding).split(' (')[0]} />
      <Stat
        label='Repaired'
        value={`${result.corrected} B`}
        hint={`of ~${Math.floor(result.recoverable * 100)}% possible`}
      />
    </dl>
  );
}
