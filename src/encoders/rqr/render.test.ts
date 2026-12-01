import { describe, expect, it } from 'vitest';
import { encode } from './v1.encoder';
import { QUIET_ZONE_CELLS, paintRqr, rqrLayout } from './render';

type Rect = { fill: string; x: number; y: number; w: number; h: number };

function record(grid: string[][], gridSize: number) {
  const layout = rqrLayout(gridSize);
  const rects: Rect[] = [];
  const ctx = {
    fillStyle: '' as string | CanvasGradient | CanvasPattern,
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push({ fill: String(this.fillStyle), x, y, w, h });
    },
  };
  paintRqr(ctx, grid, layout);
  return { layout, rects };
}

describe('RQR rendering', () => {
  it.each([21, 33, 41, 57, 73, 97, 129])('uses whole-pixel cells for a %i×%i grid', (gridSize) => {
    const layout = rqrLayout(gridSize);
    expect(Number.isInteger(layout.cellPx)).toBe(true);
    expect(layout.size).toBe(layout.cellPx * (gridSize + 2 * QUIET_ZONE_CELLS));
  });

  it('paints an opaque white quiet zone, then every cell on whole pixels with no gaps', () => {
    const { grid, gridSize } = encode('Hello, RQR world!');
    const { layout, rects } = record(grid, gridSize);
    expect(rects[0]).toEqual({ fill: '#ffffff', x: 0, y: 0, w: layout.size, h: layout.size });
    const cells = rects.slice(1);
    expect(cells).toHaveLength(gridSize * gridSize);
    for (const rect of cells) {
      expect([rect.x, rect.y, rect.w, rect.h].every(Number.isInteger)).toBe(true);
    }
    // Cells tile exactly: each starts where its left neighbour ends, inside the quiet zone.
    const margin = QUIET_ZONE_CELLS * layout.cellPx;
    expect(cells[0]).toMatchObject({ x: margin, y: margin });
    expect(cells[1].x).toBe(cells[0].x + cells[0].w);
    expect(cells[cells.length - 1].x + layout.cellPx).toBe(layout.size - margin);
  });
});
