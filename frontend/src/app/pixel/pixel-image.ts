/** Pixel art as data: a small RGBA grid and the operations the tools need. No DOM and no Angular. */

/** An image as rows of RGBA bytes, the same layout as the browser's ImageData. */
export interface PixelImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface Cell {
  x: number;
  y: number;
}

/** Largest canvas side. Beyond this it is a job for the raster editor. */
export const MAX_SIDE = 256;

/** A fully transparent image. */
export function blankImage(width: number, height: number): PixelImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

export function sameImage(a: PixelImage, b: PixelImage): boolean {
  return a.width === b.width && a.height === b.height && a.data.every((byte, i) => byte === b.data[i]);
}

/** A copy of the image with the cells set to a `#rrggbb` colour, or erased for null. Cells outside are ignored. */
export function paint(image: PixelImage, cells: Cell[], color: string | null): PixelImage {
  const data = image.data.slice();
  const rgba = color === null ? [0, 0, 0, 0] : [...[1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)), 255];
  for (const { x, y } of cells) {
    if (x >= 0 && y >= 0 && x < image.width && y < image.height) data.set(rgba, (y * image.width + x) * 4);
  }
  return { ...image, data };
}

/** The colour of a cell as `#rrggbb`, or null if it is transparent or outside the image. */
export function colorAt(image: PixelImage, { x, y }: Cell): string | null {
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return null;
  const i = (y * image.width + x) * 4;
  if (image.data[i + 3] === 0) return null;
  return '#' + [0, 1, 2].map(c => image.data[i + c].toString(16).padStart(2, '0')).join('');
}

/** The cells of a one-pixel line between two cells, ends included (Bresenham). */
export function lineCells(from: Cell, to: Cell): Cell[] {
  const cells: Cell[] = [];
  const dx = Math.abs(to.x - from.x);
  const dy = -Math.abs(to.y - from.y);
  const stepX = from.x < to.x ? 1 : -1;
  const stepY = from.y < to.y ? 1 : -1;
  let { x, y } = from;
  let error = dx + dy;
  for (;;) {
    cells.push({ x, y });
    if (x === to.x && y === to.y) return cells;
    const doubled = 2 * error;
    if (doubled >= dy) { error += dy; x += stepX; }
    if (doubled <= dx) { error += dx; y += stepY; }
  }
}

/** The cells of a rectangle spanning two opposite corners. */
export function rectCells(a: Cell, b: Cell, filled: boolean): Cell[] {
  const [left, right] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
  const [top, bottom] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  const cells: Cell[] = [];
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      if (filled || x === left || x === right || y === top || y === bottom) cells.push({ x, y });
    }
  }
  return cells;
}

/** The cells of the ellipse that fits in the box spanning two opposite corners. */
export function ellipseCells(a: Cell, b: Cell, filled: boolean): Cell[] {
  const [left, right] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
  const [top, bottom] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  const rx = (right - left + 1) / 2;
  const ry = (bottom - top + 1) / 2;
  const inside = (x: number, y: number) =>
    ((x + 0.5 - left - rx) / rx) ** 2 + ((y + 0.5 - top - ry) / ry) ** 2 <= 1;

  const cells: Cell[] = [];
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      if (!inside(x, y)) continue;
      // The outline is every inside cell with a neighbour that is not.
      if (filled || !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1)) cells.push({ x, y });
    }
  }
  return cells;
}

/** The cells a paint bucket would change: everything edge-connected to `start` that has exactly its colour. */
export function floodCells(image: PixelImage, start: Cell): Cell[] {
  const { width, height } = image;
  if (start.x < 0 || start.y < 0 || start.x >= width || start.y >= height) return [];

  const target = colorAt(image, start);
  const seen = new Uint8Array(width * height);
  const cells: Cell[] = [];
  const queue = [start];
  while (queue.length > 0) {
    const cell = queue.pop()!;
    const { x, y } = cell;
    if (x < 0 || y < 0 || x >= width || y >= height || seen[y * width + x]) continue;
    seen[y * width + x] = 1;
    if (colorAt(image, cell) !== target) continue;
    cells.push(cell);
    queue.push({ x: x + 1, y }, { x: x - 1, y }, { x, y: y + 1 }, { x, y: y - 1 });
  }
  return cells;
}

/** The image on a canvas of another size. The top-left corner stays put; new space is transparent. */
export function resized(image: PixelImage, width: number, height: number): PixelImage {
  const result = blankImage(width, height);
  const rowBytes = Math.min(width, image.width) * 4;
  for (let y = 0; y < Math.min(height, image.height); y++) {
    const from = y * image.width * 4;
    result.data.set(image.data.subarray(from, from + rowBytes), y * width * 4);
  }
  return result;
}

/** The image enlarged by a whole factor, each pixel becoming a sharp square. */
export function scaled(image: PixelImage, factor: number): PixelImage {
  const result = blankImage(image.width * factor, image.height * factor);
  for (let y = 0; y < result.height; y++) {
    for (let x = 0; x < result.width; x++) {
      const from = (Math.floor(y / factor) * image.width + Math.floor(x / factor)) * 4;
      result.data.set(image.data.subarray(from, from + 4), (y * result.width + x) * 4);
    }
  }
  return result;
}

/** The images laid over each other, first at the bottom. All must be `width` × `height`. */
export function flattened(images: PixelImage[], width: number, height: number): PixelImage {
  const result = blankImage(width, height);
  for (const { data } of images) {
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3] / 255;
      if (alpha === 0) continue;
      const under = (result.data[i + 3] / 255) * (1 - alpha);
      const total = alpha + under;
      for (let c = 0; c < 3; c++) result.data[i + c] = (data[i + c] * alpha + result.data[i + c] * under) / total;
      result.data[i + 3] = total * 255;
    }
  }
  return result;
}
