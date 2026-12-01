/**
 * Pixel-exact rendering of an RQR grid.
 *
 * Every cell covers a whole number of pixels: fractional cells (e.g. 500px / 41 cells)
 * anti-alias into semi-transparent seams between cells, and cameras read those seams as
 * thin grey/white lines that corrupt neighbouring cell colours.
 *
 * A white quiet zone surrounds the code so its corner markers always sit on white. Without
 * it, a code shown on a dark screen or page merges its black marker into the background.
 */

/** Width of the white border, in cells. */
export const QUIET_ZONE_CELLS = 2;

export type RqrLayout = {
  /** Pixels per cell (always an integer). */
  cellPx: number;
  quietCells: number;
  /** Total image side in pixels, quiet zone included. */
  size: number;
};

/** Chooses a whole-pixel cell size so the image (with quiet zone) is close to `targetPx`. */
export function rqrLayout(gridSize: number, targetPx = 1024, quietCells = QUIET_ZONE_CELLS): RqrLayout {
  const cells = gridSize + 2 * quietCells;
  const cellPx = Math.max(1, Math.round(targetPx / cells));
  return { cellPx, quietCells, size: cellPx * cells };
}

type Painter = {
  fillStyle: string | CanvasGradient | CanvasPattern;
  fillRect(x: number, y: number, w: number, h: number): void;
};

/** Paints the grid (and its white quiet zone) at the layout's exact pixel positions. */
export function paintRqr(ctx: Painter, grid: string[][], layout: RqrLayout) {
  const { cellPx, quietCells, size } = layout;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  for (let row = 0; row < grid.length; row++) {
    for (let col = 0; col < grid[row].length; col++) {
      ctx.fillStyle = grid[row][col];
      ctx.fillRect((quietCells + col) * cellPx, (quietCells + row) * cellPx, cellPx, cellPx);
    }
  }
}
