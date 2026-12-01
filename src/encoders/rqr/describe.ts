/** Human-readable redundancy of a code: Reed-Solomon strength for v2, copy count for v1. */
export function rqrRedundancyLabel({ recoverable, backupLevel }: { recoverable?: number; backupLevel: number }): string {
  return recoverable !== undefined
    ? `survives ~${Math.floor(recoverable * 100)}% damage`
    : `backup ${backupLevel.toFixed(2)}×`;
}
