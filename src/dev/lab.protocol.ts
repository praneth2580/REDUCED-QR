import type { VariantId } from './variants';

export type LabJob = {
  id: number;
  variant: VariantId;
  text: string;
  condition: number;
  frame: number;
};

export type LabResult = {
  id: number;
  ok: boolean;
  error?: string;
  corrected?: number;
  ms: number;
  cellErrorRate: number | null;
  /** Downscaled preview of the simulated camera frame. */
  preview: { width: number; height: number; buffer: ArrayBuffer };
};
