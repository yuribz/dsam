import { shapesToSvg, svgToShapes } from './svg-format';
import { Shape } from './shape';

const style = { stroke: '#112233', width: 6 };

describe('svg-format', () => {
  describe('round trip', () => {
    it('reads a pen stroke back as the same points', () => {
      const pen: Shape = { kind: 'pen', pts: [{ x: 10, y: 20 }, { x: 30, y: 40 }, { x: 50, y: 20 }], fill: null, ...style };

      expect(svgToShapes(shapesToSvg([pen], 800, 600))).toEqual([pen]);
    });

    it('reads a line back as its two end points', () => {
      const line: Shape = { kind: 'line', pts: [{ x: 5, y: 6 }, { x: 70, y: 80 }], fill: null, ...style };

      expect(svgToShapes(shapesToSvg([line], 800, 600))).toEqual([line]);
    });

    it('reads a rect back with its corners and fill', () => {
      const rect: Shape = { kind: 'rect', pts: [{ x: 10, y: 20 }, { x: 110, y: 80 }], fill: '#ffd166', ...style };

      expect(svgToShapes(shapesToSvg([rect], 800, 600))).toEqual([rect]);
    });

    it('reads an ellipse back with its bounding corners', () => {
      const ellipse: Shape = { kind: 'ellipse', pts: [{ x: 100, y: 50 }, { x: 300, y: 250 }], fill: null, ...style };

      expect(svgToShapes(shapesToSvg([ellipse], 800, 600))).toEqual([ellipse]);
    });

    it('reads a bezier with handles back as the same nodes', () => {
      const bezier: Shape = {
        kind: 'bezier',
        pts: [],
        subs: [{
          closed: false,
          nodes: [
            { x: 0, y: 0, out: { x: 20, y: 0 } },
            { x: 100, y: 50, in: { x: 80, y: 50 } },
          ],
        }],
        fill: null,
        ...style,
      };

      expect(svgToShapes(shapesToSvg([bezier], 800, 600))).toEqual([bezier]);
    });

    it('reads a path with two rings and a fill back as the same rings', () => {
      const path: Shape = {
        kind: 'path',
        pts: [],
        rings: [
          [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }],
          [{ x: 20, y: 20 }, { x: 40, y: 20 }, { x: 40, y: 40 }],
        ],
        fill: '#ffd166',
        ...style,
      };

      expect(svgToShapes(shapesToSvg([path], 800, 600))).toEqual([path]);
    });

    it('rounds pen points to one decimal place', () => {
      const pen: Shape = { kind: 'pen', pts: [{ x: 10.37, y: 20.04 }, { x: 30, y: 40 }], fill: null, ...style };

      const [back] = svgToShapes(shapesToSvg([pen], 800, 600));

      expect(back.pts[0].x).toBeCloseTo(10.4, 5);
      expect(back.pts[0].y).toBeCloseTo(20.0, 5);
    });
  });

  describe('shapesToSvg', () => {
    it('writes the viewBox and size it is given', () => {
      const svg = shapesToSvg([], 800, 600);

      expect(svg).toContain('viewBox="0 0 800 600"');
      expect(svg).toContain('width="800"');
      expect(svg).toContain('height="600"');
    });
  });

  describe('svgToShapes', () => {
    it('ignores elements it does not draw', () => {
      const text = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600">
        <circle cx="5" cy="5" r="5" />
        <polygon points="0,0 1,1 2,0" />
        <text>hello</text>
      </svg>`;

      expect(svgToShapes(text)).toEqual([]);
    });
  });
});
