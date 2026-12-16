/**
 * The bucket fill, on plain pixel data. It knows nothing about canvases, so the engine can call it
 * on a copy of the picture and the spec can run it on a tiny ImageData.
 */

/** Where the fill starts. Fractional coordinates are floored to the pixel underneath. */
export interface FillStart {
  x: number;
  y: number;
}

/**
 * Fills the region connected to `start` (4-connected: up, down, left, right, not diagonals).
 *
 * A pixel belongs to the region when each of its RGBA channels is within `tolerance` of the start
 * pixel. Matching pixels become the opaque `color`, so transparent areas fill too.
 * Edits `image.data` in place. Returns true if any pixel actually changed.
 *
 * The algorithm is a scanline fill with an explicit stack:
 *  1. Pop a pixel. Skip it if it was already painted or does not match.
 *  2. Walk left and right along its row to find the whole run of matching pixels.
 *  3. Paint that run and mark it seen, so no pixel is painted twice.
 *  4. For the rows above and below, push one seed per run of matching pixels. One seed is
 *     enough, because the run is filled from it in one go.
 */
export function floodFill(
  image: ImageData,
  start: FillStart,
  color: [number, number, number],
  tolerance: number,
): boolean {
  const width = image.width;
  const height = image.height;
  const x = Math.floor(start.x);
  const y = Math.floor(start.y);
  if (x < 0 || y < 0 || x >= width || y >= height) return false;

  // Two views of the same bytes: one pixel per 32-bit word, for fast equality tests and writes.
  const bytes = image.data;
  const pixels = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);

  // How far each channel may stray from the start pixel (0-255).
  const limit = Math.max(0, Math.min(255, Math.round(tolerance)));

  const seedIndex = y * width + x;
  const seedPixel = pixels[seedIndex];
  const seedRed = bytes[seedIndex * 4];
  const seedGreen = bytes[seedIndex * 4 + 1];
  const seedBlue = bytes[seedIndex * 4 + 2];
  const seedAlpha = bytes[seedIndex * 4 + 3];

  // The fill colour as one 32-bit word, in the platform's byte order.
  const fillPixel = new Uint32Array(new Uint8ClampedArray([color[0], color[1], color[2], 255]).buffer)[0];
  // Exact tolerance 0 and already the fill colour: nothing would change, so skip the whole walk.
  if (limit === 0 && seedPixel === fillPixel) return false;

  const matches = (index: number): boolean => {
    if (pixels[index] === seedPixel) return true;
    if (limit === 0) return false;
    const j = index * 4;
    return (
      Math.abs(bytes[j] - seedRed) <= limit &&
      Math.abs(bytes[j + 1] - seedGreen) <= limit &&
      Math.abs(bytes[j + 2] - seedBlue) <= limit &&
      Math.abs(bytes[j + 3] - seedAlpha) <= limit
    );
  };

  // `seen` marks painted pixels, so each one is painted and walked only once.
  const seen = new Uint8Array(width * height);
  let stack = new Int32Array(1024);
  let top = 0;
  const push = (index: number) => {
    if (top === stack.length) {
      const bigger = new Int32Array(stack.length * 2);
      bigger.set(stack);
      stack = bigger;
    }
    stack[top++] = index;
  };

  let changed = false;
  push(seedIndex);
  while (top > 0) {
    const index = stack[--top];
    if (seen[index] || !matches(index)) continue;

    // Step 2: widen the run left and right, staying inside this row.
    const row = Math.floor(index / width);
    const rowStart = row * width;
    const rowEnd = rowStart + width - 1;
    let left = index;
    let right = index;
    while (left > rowStart && !seen[left - 1] && matches(left - 1)) left--;
    while (right < rowEnd && !seen[right + 1] && matches(right + 1)) right++;

    // Step 3: paint the run.
    for (let k = left; k <= right; k++) {
      seen[k] = 1;
      if (pixels[k] !== fillPixel) {
        pixels[k] = fillPixel;
        changed = true;
      }
    }

    // Step 4: seed the rows above (dy = -1) and below (dy = +1). Adjacent rows are `width` apart.
    for (let dy = -1; dy <= 1; dy += 2) {
      const neighbourRow = row + dy;
      if (neighbourRow < 0 || neighbourRow >= height) continue;
      const offset = dy * width;
      let inRun = false;
      for (let k = left; k <= right; k++) {
        const candidate = !seen[k + offset] && matches(k + offset);
        if (candidate && !inRun) push(k + offset); // first pixel of each run only
        inRun = candidate;
      }
    }
  }

  return changed;
}
