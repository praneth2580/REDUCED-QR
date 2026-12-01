import { rqrRedundancyLabel } from '../encoders/rqr/describe';

type RqrStatsProps = {
  version: number;
  gridSize: number;
  cellsUsed: number;
  cellsAvailable: number;
  backupLevel: number;
  /** v2: fraction of bytes that can be damaged and still decode. */
  recoverable?: number;
  /** v2 decode only: bytes Reed-Solomon repaired. */
  corrected?: number;
};

/** Summary row shown under a generated or decoded RQR code. */
export function RqrStats(props: RqrStatsProps) {
  const { version, gridSize, cellsUsed, cellsAvailable, corrected } = props;
  return (
    <div className='flex flex-wrap gap-2 justify-center items-center text-gray-700'>
      <p className='w-fit'>v{version}</p>
      <p className='w-fit'>
        {gridSize}x{gridSize}
      </p>
      <p className='w-fit'>
        {cellsUsed}/{cellsAvailable} cells
      </p>
      <p className='w-fit'>{rqrRedundancyLabel(props)}</p>
      {corrected !== undefined && corrected > 0 && <p className='w-fit'>repaired {corrected} bytes</p>}
    </div>
  );
}
