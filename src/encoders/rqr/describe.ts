import { PAYLOAD_MODE_NAMES, type PayloadMode } from './payload';

/** Human-readable error-correction strength of a code. */
export function rqrRedundancyLabel({ recoverable }: { recoverable: number }): string {
  return `survives ~${Math.floor(recoverable * 100)}% damage`;
}

/** Human-readable name of how the text was packed. */
export function rqrEncodingLabel(encoding: PayloadMode): string {
  return PAYLOAD_MODE_NAMES[encoding] ?? 'unknown';
}
