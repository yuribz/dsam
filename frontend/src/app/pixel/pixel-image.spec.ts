import {
  blankImage, colorAt, ellipseCells, floodCells, lineCells, paint, rectCells, resized, sameImage, flattened, scaled,
} from './pixel-image';

const at = (x: number, y: number) => ({ x, y });
const red = '#ff0000';

describe('pixel image', () => {
  it('paints a copy and leaves the original alone', () => {
    const before = blankImage(4, 4);
    const after = paint(before, [at(1, 2)], red);

    expect(colorAt(after, at(1, 2))).toBe(red);
    expect(colorAt(before, at(1, 2))).toBeNull();
  });

  it('erases with a null colour', () => {
    const image = paint(paint(blankImage(2, 2), [at(0, 0)], red), [at(0, 0)], null);

    expect(sameImage(image, blankImage(2, 2))).toBeTrue();
  });

  it('ignores cells outside the image instead of wrapping them', () => {
    const image = paint(blankImage(2, 2), [at(2, 0), at(-1, 1), at(0, 5)], red);

    expect(sameImage(image, blankImage(2, 2))).toBeTrue();
  });

  it('draws a diagonal line with one cell per step', () => {
    expect(lineCells(at(0, 0), at(3, 3))).toEqual([at(0, 0), at(1, 1), at(2, 2), at(3, 3)]);
  });

  it('draws a line in either direction, ends included', () => {
    expect(lineCells(at(3, 1), at(0, 1))).toEqual([at(3, 1), at(2, 1), at(1, 1), at(0, 1)]);
    expect(lineCells(at(2, 2), at(2, 2))).toEqual([at(2, 2)]);
  });

  it('draws a rectangle outline or a filled one, from any corner', () => {
    expect(rectCells(at(3, 3), at(0, 0), false).length).toBe(12);
    expect(rectCells(at(0, 0), at(3, 3), true).length).toBe(16);
  });

  it('draws an ellipse inside its box, hollow unless filled', () => {
    const outline = ellipseCells(at(0, 0), at(8, 8), false);
    const filled = ellipseCells(at(0, 0), at(8, 8), true);

    expect(outline).toContain(at(4, 0));
    expect(outline).not.toContain(at(4, 4));
    expect(filled).toContain(at(4, 4));
    expect(filled).not.toContain(at(0, 0));
  });

  it('floods up to a wall of another colour', () => {
    const wall = paint(blankImage(5, 3), lineCells(at(2, 0), at(2, 2)), red);

    expect(floodCells(wall, at(0, 0)).length).toBe(6);
  });

  it('does not flood through diagonal gaps', () => {
    const image = paint(blankImage(2, 2), [at(1, 0), at(0, 1)], red);

    expect(floodCells(image, at(0, 0))).toEqual([at(0, 0)]);
  });

  it('keeps the top-left when resizing', () => {
    const image = paint(blankImage(4, 4), [at(1, 1), at(3, 3)], red);

    const smaller = resized(image, 2, 3);

    expect(colorAt(smaller, at(1, 1))).toBe(red);
    expect(smaller.data.length).toBe(2 * 3 * 4);
    expect(colorAt(resized(smaller, 6, 6), at(1, 1))).toBe(red);
  });

  it('scales each pixel into a solid square', () => {
    const big = scaled(paint(blankImage(2, 1), [at(1, 0)], red), 3);

    expect([big.width, big.height]).toEqual([6, 3]);
    expect(colorAt(big, at(5, 2))).toBe(red);
    expect(colorAt(big, at(2, 2))).toBeNull();
  });
});

describe('flattened', () => {
  const red = paint(blankImage(2, 1), [{ x: 0, y: 0 }, { x: 1, y: 0 }], '#ff0000');
  const blue = paint(blankImage(2, 1), [{ x: 1, y: 0 }], '#0000ff');

  it('shows the upper image where it has pixels and the lower one where it does not', () => {
    const result = flattened([red, blue], 2, 1);
    expect(colorAt(result, { x: 0, y: 0 })).toBe('#ff0000');
    expect(colorAt(result, { x: 1, y: 0 })).toBe('#0000ff');
  });

  it('mixes a half-transparent pixel with what is under it', () => {
    const glass = { width: 2, height: 1, data: new Uint8ClampedArray([0, 0, 255, 51, 0, 0, 0, 0]) };
    expect([...flattened([red, glass], 2, 1).data.slice(0, 4)]).toEqual([204, 0, 51, 255]);
  });

  it('is transparent when no images are visible', () => {
    expect(sameImage(flattened([], 2, 1), blankImage(2, 1))).toBeTrue();
  });
});
