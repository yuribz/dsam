import { floodFill } from './flood-fill';

const RED: [number, number, number] = [255, 0, 0];

/** Reads the RGBA bytes of one pixel. */
function pixel(image: ImageData, x: number, y: number): number[] {
  const i = (y * image.width + x) * 4;
  return Array.from(image.data.slice(i, i + 4));
}

/** Sets one pixel to an opaque colour. */
function paint(image: ImageData, x: number, y: number, [r, g, b]: number[]) {
  const i = (y * image.width + x) * 4;
  image.data.set([r, g, b, 255], i);
}

describe('floodFill', () => {
  it('fills only inside a closed square', () => {
    const image = new ImageData(8, 8);
    // A black 4x4 outline with its top-left corner at (2, 2).
    for (let i = 2; i <= 5; i++) {
      paint(image, i, 2, [0, 0, 0]);
      paint(image, i, 5, [0, 0, 0]);
      paint(image, 2, i, [0, 0, 0]);
      paint(image, 5, i, [0, 0, 0]);
    }

    const changed = floodFill(image, { x: 3, y: 3 }, RED, 0);

    expect(changed).toBeTrue();
    expect(pixel(image, 3, 3)).toEqual([255, 0, 0, 255]);
    expect(pixel(image, 4, 4)).toEqual([255, 0, 0, 255]);
    expect(pixel(image, 2, 2)).toEqual([0, 0, 0, 255]); // the outline is untouched
    expect(pixel(image, 0, 0)).toEqual([0, 0, 0, 0]); // outside the square stays transparent
    expect(pixel(image, 7, 7)).toEqual([0, 0, 0, 0]);
  });

  it('treats near colours as the same only when the tolerance allows it', () => {
    // A grey 8x8 picture with its last column one step redder.
    const image = new ImageData(8, 8);
    for (let i = 0; i < image.data.length; i += 4) image.data.set([100, 100, 100, 255], i);
    for (let y = 0; y < 8; y++) paint(image, 7, y, [110, 100, 100]);

    const strict = new ImageData(new Uint8ClampedArray(image.data), 8, 8);
    floodFill(strict, { x: 0, y: 0 }, RED, 0);
    expect(pixel(strict, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(strict, 7, 0)).toEqual([110, 100, 100, 255]); // not within tolerance 0

    const loose = new ImageData(new Uint8ClampedArray(image.data), 8, 8);
    floodFill(loose, { x: 0, y: 0 }, RED, 10);
    expect(pixel(loose, 7, 0)).toEqual([255, 0, 0, 255]); // within tolerance 10
  });

  it('returns false when filling a pixel with the colour it already has', () => {
    const image = new ImageData(4, 4);
    for (let i = 0; i < image.data.length; i += 4) image.data.set([255, 0, 0, 255], i);
    const before = new Uint8ClampedArray(image.data);

    expect(floodFill(image, { x: 1, y: 1 }, RED, 0)).toBeFalse();
    expect(image.data).toEqual(before);
  });

  it('does nothing and returns false when the start is outside the image', () => {
    const image = new ImageData(4, 4);
    const before = new Uint8ClampedArray(image.data);

    expect(floodFill(image, { x: -1, y: 0 }, RED, 0)).toBeFalse();
    expect(floodFill(image, { x: 4, y: 0 }, RED, 0)).toBeFalse();
    expect(floodFill(image, { x: 0, y: 4 }, RED, 0)).toBeFalse();
    expect(image.data).toEqual(before);
  });

  it('floors a fractional start to the pixel underneath', () => {
    const image = new ImageData(4, 4);

    expect(floodFill(image, { x: 1.9, y: 2.2 }, RED, 0)).toBeTrue();
    expect(pixel(image, 1, 2)).toEqual([255, 0, 0, 255]);
  });
});
