import { booleanOp, Point, Region, Ring } from './boolean';

/** Shoelace formula for one ring; the sign depends on winding, so callers take abs. */
function ringArea(ring: Ring): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/**
 * Total area of a result: the sum of the signed ring areas. The result is even-odd, so a hole
 * comes back as a ring wound the other way (negative area) and subtracts from its outline.
 */
function areaOf(region: Region): number {
  return region.reduce((total, ring) => total + ringArea(ring), 0);
}

/** Axis-aligned square with its bottom-left corner at (x, y). */
function square(x: number, y: number, size: number): Ring {
  return [
    { x, y },
    { x: x + size, y },
    { x: x + size, y: y + size },
    { x, y: y + size },
  ] as Point[];
}

describe('booleanOp', () => {
  // Two 10x10 squares overlapping in a 5x5 corner: overlap area is 25.
  const a: Region = [square(0, 0, 10)];
  const b: Region = [square(5, 5, 10)];

  it('union covers both squares once: 100 + 100 - 25 = 175', () => {
    expect(areaOf(booleanOp([a, b], 'union'))).toBeCloseTo(175, 6);
  });

  it('intersect keeps only the overlap: 25', () => {
    expect(areaOf(booleanOp([a, b], 'intersect'))).toBeCloseTo(25, 6);
  });

  it('subtract removes the second square from the first: 100 - 25 = 75', () => {
    expect(areaOf(booleanOp([a, b], 'subtract'))).toBeCloseTo(75, 6);
  });

  it('exclude keeps the parts covered by only one square: 175 - 25 = 150', () => {
    expect(areaOf(booleanOp([a, b], 'exclude'))).toBeCloseTo(150, 6);
  });

  it('intersect of disjoint squares is empty', () => {
    const far: Region = [square(20, 20, 10)];

    expect(booleanOp([a, far], 'intersect')).toEqual([]);
  });
});
