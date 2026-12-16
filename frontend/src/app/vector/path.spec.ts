import {
  corners,
  ellipseSubpath,
  flatten,
  parsePathD,
  pathD,
  smoothNode,
  Subpath,
  translateSubs,
} from './path';

describe('path', () => {
  describe('pathD', () => {
    it('writes an open straight subpath as M followed by L commands', () => {
      const sub = corners([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }], false);

      expect(pathD([sub])).toBe('M 0 0 L 10 0 L 10 5');
    });

    it('writes a closed straight subpath with the closing edge and Z', () => {
      const sub = corners([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }], true);

      expect(pathD([sub])).toBe('M 0 0 L 10 0 L 10 5 L 0 0 Z');
    });

    it('writes a segment as a cubic C command when one end has a handle', () => {
      const sub: Subpath = {
        closed: false,
        nodes: [
          { x: 0, y: 0, out: { x: 5, y: 0 } },
          { x: 10, y: 0, in: { x: 5, y: 5 } },
        ],
      };

      expect(pathD([sub])).toBe('M 0 0 C 5 0 5 5 10 0');
    });

    it('returns an empty string for no subpaths', () => {
      expect(pathD([])).toBe('');
    });
  });

  describe('parsePathD', () => {
    it('reads back the nodes of an open straight subpath', () => {
      const [sub] = parsePathD('M 0 0 L 10 0 L 10 5');

      expect(sub.closed).toBeFalse();
      expect(sub.nodes.length).toBe(3);
      expect(sub.nodes[2].x).toBeCloseTo(10, 5);
      expect(sub.nodes[2].y).toBeCloseTo(5, 5);
    });

    it('round-trips node positions of a closed straight subpath', () => {
      const original = corners([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }], true);

      const [back] = parsePathD(pathD([original]));

      expect(back.closed).toBeTrue();
      expect(back.nodes.length).toBe(3);
      original.nodes.forEach((n, i) => {
        expect(back.nodes[i].x).toBeCloseTo(n.x, 5);
        expect(back.nodes[i].y).toBeCloseTo(n.y, 5);
      });
    });

    it('round-trips handles of a curved open subpath', () => {
      const original: Subpath = {
        closed: false,
        nodes: [
          { x: 0, y: 0, out: { x: 5, y: 0 } },
          { x: 10, y: 0, in: { x: 5, y: 5 } },
        ],
      };

      const [back] = parsePathD(pathD([original]));

      expect(back.nodes[0].out!.x).toBeCloseTo(5, 5);
      expect(back.nodes[0].out!.y).toBeCloseTo(0, 5);
      expect(back.nodes[1].in!.x).toBeCloseTo(5, 5);
      expect(back.nodes[1].in!.y).toBeCloseTo(5, 5);
    });

    it('leaves handles undefined on nodes that have none', () => {
      const [sub] = parsePathD('M 0 0 L 10 0');

      expect(sub.nodes[0].out).toBeUndefined();
      expect(sub.nodes[1].in).toBeUndefined();
    });

    it('ignores commands that come before the first M', () => {
      expect(parsePathD('L 1 1 M 0 0 L 2 2')[0].nodes.length).toBe(2);
    });
  });

  describe('corners', () => {
    it('makes nodes with no handles', () => {
      const sub = corners([{ x: 1, y: 2 }, { x: 3, y: 4 }], false);

      expect(sub.nodes.every(n => n.in === undefined && n.out === undefined)).toBeTrue();
    });

    it('keeps the closed flag it was given', () => {
      expect(corners([{ x: 0, y: 0 }], true).closed).toBeTrue();
      expect(corners([{ x: 0, y: 0 }], false).closed).toBeFalse();
    });

    it('copies the points so later changes do not leak back', () => {
      const pts = [{ x: 1, y: 2 }];
      const sub = corners(pts, false);

      pts[0].x = 99;

      expect(sub.nodes[0].x).toBe(1);
    });
  });

  describe('translateSubs', () => {
    const sub: Subpath = {
      closed: false,
      nodes: [
        { x: 0, y: 0, in: { x: -1, y: 0 }, out: { x: 1, y: 0 } },
        { x: 10, y: 10 },
      ],
    };

    it('moves nodes by the given offset', () => {
      const [moved] = translateSubs([sub], 5, -2);

      expect(moved.nodes[0].x).toBe(5);
      expect(moved.nodes[0].y).toBe(-2);
      expect(moved.nodes[1].x).toBe(15);
      expect(moved.nodes[1].y).toBe(8);
    });

    it('moves both handles along with their node', () => {
      const [moved] = translateSubs([sub], 5, -2);

      expect(moved.nodes[0].in).toEqual({ x: 4, y: -2 });
      expect(moved.nodes[0].out).toEqual({ x: 6, y: -2 });
    });

    it('keeps nodes without handles handle-free', () => {
      const [moved] = translateSubs([sub], 5, -2);

      expect(moved.nodes[1].in).toBeUndefined();
      expect(moved.nodes[1].out).toBeUndefined();
    });

    it('does not modify the original subpath', () => {
      translateSubs([sub], 5, -2);

      expect(sub.nodes[0].x).toBe(0);
      expect(sub.nodes[0].out).toEqual({ x: 1, y: 0 });
    });
  });

  describe('smoothNode', () => {
    it('gives an interior node both an in and an out handle', () => {
      const sub = corners([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }], false);

      const smooth = smoothNode(sub, 1);

      expect(smooth.in).toBeDefined();
      expect(smooth.out).toBeDefined();
    });

    it('places handles on the line through the neighbours, a third of the way along', () => {
      const sub = corners([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }], false);

      const smooth = smoothNode(sub, 1);

      expect(smooth.in!.x).toBeCloseTo(10 - 10 / 3, 6);
      expect(smooth.in!.y).toBeCloseTo(0, 6);
      expect(smooth.out!.x).toBeCloseTo(10 + 10 / 3, 6);
      expect(smooth.out!.y).toBeCloseTo(0, 6);
    });

    it('keeps the node where it was', () => {
      const sub = corners([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }], false);

      const smooth = smoothNode(sub, 1);

      expect(smooth.x).toBe(10);
      expect(smooth.y).toBe(0);
    });

    it('uses the wrap-around neighbours on a closed subpath', () => {
      const sub = corners([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], true);

      const smooth = smoothNode(sub, 0);

      expect(smooth.in).toBeDefined();
      expect(smooth.out).toBeDefined();
    });
  });

  describe('ellipseSubpath', () => {
    const ellipse = ellipseSubpath(0, 0, 100, 50);

    it('is a closed subpath with four nodes', () => {
      expect(ellipse.closed).toBeTrue();
      expect(ellipse.nodes.length).toBe(4);
    });

    it('puts its nodes at the middles of the box edges', () => {
      const points = ellipse.nodes.map(n => [n.x, n.y]);

      expect(points).toEqual([[100, 25], [50, 50], [0, 25], [50, 0]]);
    });

    it('keeps every node and handle inside the box', () => {
      const all = ellipse.nodes.flatMap(n => [n, n.in!, n.out!]);

      expect(all.every(p => p.x >= 0 && p.x <= 100 && p.y >= 0 && p.y <= 50)).toBeTrue();
    });
  });

  describe('flatten', () => {
    it('returns null for no subpaths', () => {
      expect(flatten([])).toBeNull();
    });

    it('returns null when a closed subpath has fewer than three points', () => {
      expect(flatten([corners([{ x: 0, y: 0 }, { x: 1, y: 1 }], true)])).toBeNull();
    });

    it('returns one ring of the corner points for a closed straight square', () => {
      const square = corners([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], true);

      const rings = flatten([square]);

      expect(rings!.length).toBe(1);
      expect(rings![0]).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]);
    });

    it('samples 32 points per curved segment', () => {
      const rings = flatten([ellipseSubpath(0, 0, 100, 50)]);

      expect(rings!.length).toBe(1);
      expect(rings![0].length).toBe(4 * 32);
    });

    it('keeps flattened curve points inside the box of the ellipse', () => {
      const rings = flatten([ellipseSubpath(0, 0, 100, 50)]);

      expect(rings![0].every(p => p.x >= -1e-9 && p.x <= 100 + 1e-9 && p.y >= -1e-9 && p.y <= 50 + 1e-9)).toBeTrue();
    });
  });
});
