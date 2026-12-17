/**
 * The SVG this editor saves and opens. The writer and the reader agree on one small subset of SVG,
 * so a saved drawing reads back as editable shapes; other SVG elements are ignored.
 */
import { Layer, LayerStack, MAX_LAYERS, makeLayer, needsLayerData, singleLayer, stackOf } from '../core/layers';
import { Point, Region } from './boolean';
import { PathNode, parsePathD, pathD } from './path';
import { Shape, boundingBox, outlineOf } from './shape';

/** The `d` of an open pen stroke: M then L to each point. */
export function penPathD(shape: Shape): string {
  return 'M ' + shape.pts.map(p => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ');
}

/** The `d` of closed polygons, each one a ring of points with Z. */
export function ringsPathD(rings: Region): string {
  return rings.map(r => 'M ' + r.map(p => `${+p.x.toFixed(3)} ${+p.y.toFixed(3)}`).join(' L ') + ' Z').join(' ');
}

/** The `d` of a shape's outline as bezier nodes, used to draw and hit-test it. */
export function outlinePathD(shape: Shape): string {
  return pathD(outlineOf(shape));
}

/** The curve being placed: its nodes, plus a preview segment to where the pointer hovers. */
export function curvePathD(nodes: PathNode[], hover: Point | null): string {
  return pathD([{ closed: false, nodes: hover ? [...nodes, { ...hover }] : nodes }]);
}

/** Writes the shapes as a plain SVG document of the given size. */
export function shapesToSvg(shapes: Shape[], width: number, height: number): string {
  return svgDocument(shapeLines(shapes), width, height);
}

/** Writes a layered drawing as SVG: one `<g>` per layer, hidden ones kept but not displayed. */
export function layersToSvg(stack: LayerStack<Shape[]>, width: number, height: number): string {
  if (!needsLayerData(stack)) return shapesToSvg(stack.layers[0].content, width, height);
  const lines = stack.layers.flatMap(layer => [
    `  <g data-layer="${escapeAttribute(layer.name)}"${layer.visible ? '' : ' display="none"'}>`,
    ...shapeLines(layer.content).map(line => '  ' + line),
    '  </g>',
  ]);
  return svgDocument(lines, width, height);
}

function svgDocument(lines: string[], width: number, height: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">\n${lines.join('\n')}\n</svg>\n`;
}

function escapeAttribute(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function shapeLines(shapes: Shape[]): string[] {
  return shapes.map(shape => {
    const common = `stroke="${shape.stroke}" stroke-width="${shape.width}" fill="${shape.fill ?? 'none'}" stroke-linecap="round" stroke-linejoin="round"`;
    switch (shape.kind) {
      case 'pen':
        return `  <path d="${penPathD(shape)}" ${common} />`;
      case 'path':
        return `  <path d="${ringsPathD(shape.rings!)}" fill-rule="evenodd" ${common} />`;
      case 'bezier':
        return `  <path data-kind="bezier" d="${pathD(shape.subs!)}" fill-rule="evenodd" ${common} />`;
      case 'line':
        return `  <line x1="${shape.pts[0].x}" y1="${shape.pts[0].y}" x2="${shape.pts[1].x}" y2="${shape.pts[1].y}" ${common} />`;
      case 'rect': {
        const box = boundingBox(shape);
        return `  <rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" ${common} />`;
      }
      case 'ellipse': {
        const box = boundingBox(shape);
        return `  <ellipse cx="${box.x + box.w / 2}" cy="${box.y + box.h / 2}" rx="${box.w / 2}" ry="${box.h / 2}" ${common} />`;
      }
    }
  });
}

/**
 * Reads an SVG as layers. Drawings saved with layers come back as they were; any other SVG
 * is one layer. More layers than the editor allows are merged into the top one.
 */
export function svgToLayers(text: string): LayerStack<Shape[]> {
  const svg = new DOMParser().parseFromString(text, 'image/svg+xml');
  const groups = Array.from(svg.documentElement.children).filter(e => e.tagName === 'g' && e.hasAttribute('data-layer'));
  if (!groups.length) return singleLayer(shapesIn(svg));

  const layers: Layer<Shape[]>[] = [];
  for (const group of groups) {
    const shapes = shapesIn(group);
    if (layers.length < MAX_LAYERS) {
      layers.push(makeLayer(group.getAttribute('data-layer')!, shapes, group.getAttribute('display') !== 'none'));
    } else {
      layers[MAX_LAYERS - 1].content.push(...shapes);
    }
  }
  return stackOf(layers);
}

/** Reads back the SVG that `shapesToSvg` writes, plus plain path, line, rect and ellipse elements. */
export function svgToShapes(text: string): Shape[] {
  return shapesIn(new DOMParser().parseFromString(text, 'image/svg+xml'));
}

function shapesIn(svg: Document | Element): Shape[] {
  const num = (element: Element, name: string) => Number(element.getAttribute(name) ?? 0);
  const numbersToPoints = (data: string) => {
    const nums = data.match(/-?[\d.]+/g)?.map(Number) ?? [];
    const pts: Point[] = [];
    for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i], y: nums[i + 1] });
    return pts;
  };
  const shapes: Shape[] = [];

  for (const element of Array.from(svg.querySelectorAll('path, line, rect, ellipse'))) {
    const fillAttr = element.getAttribute('fill');
    const style = {
      stroke: element.getAttribute('stroke') ?? '#1d2330',
      fill: fillAttr && fillAttr !== 'none' ? fillAttr : null,
      width: num(element, 'stroke-width') || 4,
    };

    switch (element.tagName) {
      case 'path': {
        const data = element.getAttribute('d') ?? '';
        if (element.getAttribute('data-kind') === 'bezier') {
          const subs = parsePathD(data);
          if (subs.length) shapes.push({ kind: 'bezier', pts: [], subs, ...style });
        } else if (data.includes('Z')) {
          // Closed rings: the result of a boolean operation.
          const rings = data.split('M').map(numbersToPoints).filter(r => r.length >= 3);
          if (rings.length) shapes.push({ kind: 'path', pts: [], rings, ...style });
        } else {
          const pts = numbersToPoints(data);
          if (pts.length) shapes.push({ kind: 'pen', pts, ...style, fill: null });
        }
        break;
      }
      case 'line':
        shapes.push({
          kind: 'line',
          pts: [{ x: num(element, 'x1'), y: num(element, 'y1') }, { x: num(element, 'x2'), y: num(element, 'y2') }],
          ...style,
          fill: null,
        });
        break;
      case 'rect': {
        const x = num(element, 'x');
        const y = num(element, 'y');
        shapes.push({
          kind: 'rect',
          pts: [{ x, y }, { x: x + num(element, 'width'), y: y + num(element, 'height') }],
          ...style,
        });
        break;
      }
      case 'ellipse': {
        const cx = num(element, 'cx');
        const cy = num(element, 'cy');
        const rx = num(element, 'rx');
        const ry = num(element, 'ry');
        shapes.push({
          kind: 'ellipse',
          pts: [{ x: cx - rx, y: cy - ry }, { x: cx + rx, y: cy + ry }],
          ...style,
        });
        break;
      }
    }
  }
  return shapes;
}
