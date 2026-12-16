import { PathNode } from './path';
import { Shape } from './shape';
import { deleteNodes, dragHandle, isSmooth, moveNode, nodeKey, parseNodeKey } from './node-editing';

const style = { stroke: '#000000', fill: null, width: 2 };

/** A shape with one open subpath through the given nodes. */
function bezierOf(nodes: PathNode[]): Shape {
  return { kind: 'bezier', pts: [], subs: [{ closed: false, nodes }], ...style };
}

describe('node-editing', () => {
  it('round-trips a node key', () => {
    expect(parseNodeKey(nodeKey(3, 1, 7))).toEqual([3, 1, 7]);
  });

  describe('moveNode', () => {
    it('moves the node and both of its handles', () => {
      const node: PathNode = { x: 0, y: 0, in: { x: -5, y: 0 }, out: { x: 5, y: 0 } };

      expect(moveNode(node, 10, 20)).toEqual({ x: 10, y: 20, in: { x: 5, y: 20 }, out: { x: 15, y: 20 } });
    });
  });

  describe('isSmooth', () => {
    it('is true when both handles point opposite ways', () => {
      expect(isSmooth({ x: 0, y: 0, in: { x: -5, y: 0 }, out: { x: 5, y: 0 } })).toBeTrue();
    });

    it('is false for a corner', () => {
      expect(isSmooth({ x: 0, y: 0, in: { x: -5, y: 0 }, out: { x: 0, y: 5 } })).toBeFalse();
    });

    it('is false when a handle is missing', () => {
      expect(isSmooth({ x: 0, y: 0, out: { x: 5, y: 0 } })).toBeFalse();
    });
  });

  describe('dragHandle', () => {
    const smooth: PathNode = { x: 0, y: 0, in: { x: -10, y: 0 }, out: { x: 10, y: 0 } };

    it('keeps the opposite handle in line and at its length when smooth', () => {
      const next = dragHandle(smooth, 'out', 0, 10, true);

      // The out handle moves to (10, 10), so the in handle points the other way at the same length.
      expect(next.out).toEqual({ x: 10, y: 10 });
      expect(next.in!.x).toBeCloseTo(-10 / Math.SQRT2, 6);
      expect(next.in!.y).toBeCloseTo(-10 / Math.SQRT2, 6);
      expect(Math.hypot(next.in!.x, next.in!.y)).toBeCloseTo(10, 6);
    });

    it('moves only the dragged handle when not keeping the node smooth', () => {
      const next = dragHandle(smooth, 'out', 0, 10, false);

      expect(next.out).toEqual({ x: 10, y: 10 });
      expect(next.in).toEqual({ x: -10, y: 0 });
    });
  });

  describe('deleteNodes', () => {
    it('drops a subpath left with fewer than two nodes', () => {
      const shape: Shape = {
        kind: 'bezier',
        pts: [],
        subs: [
          { closed: false, nodes: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }] },
          { closed: false, nodes: [{ x: 0, y: 50 }, { x: 10, y: 50 }] },
        ],
        ...style,
      };

      const result = deleteNodes([shape], [nodeKey(0, 1, 0)]);

      expect(result.shapes.length).toBe(1);
      expect(result.shapes[0].subs!.length).toBe(1);
      expect(result.shapes[0].subs![0].nodes.length).toBe(3);
      expect(result.keptIndices).toEqual([0]);
    });

    it('drops a shape whose only subpath is left with fewer than two nodes', () => {
      const short = bezierOf([{ x: 0, y: 0 }, { x: 10, y: 0 }]);
      const pen: Shape = { kind: 'pen', pts: [{ x: 0, y: 0 }, { x: 1, y: 1 }], ...style };

      const result = deleteNodes([short, pen], [nodeKey(0, 0, 0)]);

      expect(result.shapes).toEqual([pen]);
      expect(result.keptIndices).toEqual([1]);
    });
  });
});
