import { useEffect, useRef } from 'react';

type Props = {
  /** Cell colours, row by row. */
  cells: string[][];
  /** White margin around the code, in cells. */
  quiet: number;
  /** On-screen pixels per cell (whole pixels keep cells crisp). */
  cellPx: number;
  label: string;
  className?: string;
};

/** Draws a 2D code (RQR or QR) with whole-pixel cells, sharp on high-DPI screens. */
export function CodeCanvas({ cells, quiet, cellPx, label, className = '' }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const side = (cells.length + 2 * quiet) * cellPx;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const scale = Math.max(1, Math.round(window.devicePixelRatio || 1));
    canvas.width = side * scale;
    canvas.height = side * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, side, side);
    cells.forEach((row, r) =>
      row.forEach((colour, c) => {
        ctx.fillStyle = colour;
        ctx.fillRect((quiet + c) * cellPx, (quiet + r) * cellPx, cellPx, cellPx);
      })
    );
  }, [cells, quiet, cellPx, side]);

  return (
    <canvas
      ref={ref}
      role='img'
      aria-label={label}
      className={`block ${className}`}
      style={{ width: side, height: side, imageRendering: 'pixelated' }}
    />
  );
}
