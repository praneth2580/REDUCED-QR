import { rgbToHex } from '../utils';
import version from '../../versions.json';

export const v1Info = version['1'];

type Marker = {
  name: string;
  coords: number[][];
  color: (x: number, y: number) => string;
};

export function calculateMarkers(gridSize: number): Marker[] {
  return [
    {
      name: 'top-left',
      coords: [
        [0, 0],
        [0, 1],
        [1, 0],
        [0, 2],
        [2, 0],
      ],
      color: (x: number, y: number) => rgbToHex(x + y === 2 ? 127 : 225, 0, 0),
    },
    {
      name: 'bottom-left',
      coords: [
        [gridSize - 1, 0],
        [gridSize - 1, 1],
        [gridSize - 2, 0],
        [gridSize - 3, 0],
        [gridSize - 1, 2],
      ],
      color: (x: number, y: number) => rgbToHex(0, y === 2 || x === gridSize - 3 ? 127 : 225, 0),
    },
    {
      name: 'top-right',
      coords: [
        [0, gridSize - 1],
        [0, gridSize - 2],
        [1, gridSize - 1],
        [0, gridSize - 3],
        [2, gridSize - 1],
      ],
      color: (x: number, y: number) => rgbToHex(0, 0, x === 2 || y === gridSize - 3 ? 127 : 225),
    },
    {
      name: 'bottom-right',
      coords: [
        [gridSize - 1, gridSize - 1],
        [gridSize - 1, gridSize - 2],
        [gridSize - 2, gridSize - 1],
        [gridSize - 3, gridSize - 1],
        [gridSize - 1, gridSize - 3],
      ],
      color: () => rgbToHex(0, 0, 0),
    },
  ];
}

type GridLayout = {
  /** Marker colour per cell index (row * gridSize + col), or null. */
  markerColors: Array<string | null>;
  /** 1 where the cell is the white quiet border around a marker. */
  border: Uint8Array;
  dataCells: number;
};

// Geometry depends only on the grid size, but these lookups run for every cell many times
// per decode attempt, so each size's layout is computed once and cached.
const layoutCache = new Map<number, GridLayout>();

function layout(gridSize: number): GridLayout {
  const cached = layoutCache.get(gridSize);
  if (cached) return cached;

  const cells = gridSize * gridSize;
  const markerColors = new Array<string | null>(cells).fill(null);
  const border = new Uint8Array(cells);
  const markers = calculateMarkers(gridSize);

  for (const marker of markers) {
    for (const [mx, my] of marker.coords) {
      const index = mx * gridSize + my;
      // First marker wins, matching the original lookup order.
      if (markerColors[index] === null) markerColors[index] = marker.color(mx, my);
    }
  }
  for (const marker of markers) {
    for (const [mx, my] of marker.coords) {
      for (let x = mx - 1; x <= mx + 1; x++) {
        for (let y = my - 1; y <= my + 1; y++) {
          if (x < 0 || y < 0 || x >= gridSize || y >= gridSize) continue;
          const index = x * gridSize + y;
          // Border cells are any non-marker cell touching a marker cell (incl. diagonals).
          if (!(x === mx && y === my)) border[index] = 1;
        }
      }
    }
  }

  let dataCells = 0;
  for (let i = 0; i < cells; i++) {
    if (markerColors[i] === null && !border[i]) dataCells++;
  }

  const result = { markerColors, border, dataCells };
  layoutCache.set(gridSize, result);
  return result;
}

function inGrid(x: number, y: number, gridSize: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < gridSize && y < gridSize;
}

export function isBorder(x: number, y: number, gridSize: number, borderSize = 1): boolean {
  if (borderSize !== 1 || !inGrid(x, y, gridSize)) return isBorderSlow(x, y, gridSize, borderSize);
  return layout(gridSize).border[x * gridSize + y] === 1;
}

function isBorderSlow(x: number, y: number, gridSize: number, borderSize: number): boolean {
  const markers = calculateMarkers(gridSize);
  const allMarkerCoords = markers.flatMap((marker) => marker.coords);

  return allMarkerCoords.some(([mx, my]) => {
    const dx = Math.abs(mx - x);
    const dy = Math.abs(my - y);
    const withinBorder = dx <= borderSize && dy <= borderSize;
    const isMarker = dx === 0 && dy === 0;
    return withinBorder && !isMarker;
  });
}

export function getCalibrationMarkerColor(x: number, y: number, gridSize: number): string | null {
  if (!inGrid(x, y, gridSize)) return null;
  return layout(gridSize).markerColors[x * gridSize + y];
}

export function isDataCell(x: number, y: number, gridSize: number): boolean {
  return !getCalibrationMarkerColor(x, y, gridSize) && !isBorder(x, y, gridSize, 1);
}

export function countDataCells(gridSize: number): number {
  return layout(gridSize).dataCells;
}
