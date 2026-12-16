/**
 * What a shape on the canvas is, where it sits and the area it covers. Plain geometry: no screen,
 * no pointer and no Angular in here.
 */
import { BooleanOp, Point, Region, booleanOp } from './boolean';
import { Subpath, corners, ellipseSubpath, flatten, translateSubs } from './path';

/** Size of the drawing canvas in user units. The SVG viewBox and raster exports use it. */
export const CANVAS_WIDTH = 800;
export const CANVAS_HEIGHT = 600;

/** How many straight edges stand in for an ellipse in boolean operations. */
const ELLIPSE_STEPS = 128;

/**
 * One object on the canvas. Pen uses all points; line, rect and ellipse use the first two as
 * corners; path (the result of a boolean operation) uses `rings`, filled even-odd; bezier (drawn
 * with the curve tool, or any shape after its nodes were edited) uses `subs`.
 */
export interface Shape {
  kind: 'pen' | 'line' | 'rect' | 'ellipse' | 'path' | 'bezier';
  pts: Point[];
  rings?: Region;
  subs?: Subpath[];
  stroke: string;
  fill: string | null;
  width: number;
}

/** The tools that draw a new shape by dragging it out. */
export type DrawTool = 'pen' | 'line' | 'rect' | 'ellipse';

/** Moves a shape by (dx, dy), handles included. */
export function translateShape(shape: Shape, dx: number, dy: number): Shape {
  const move = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
  return {
    ...shape,
    pts: shape.pts.map(move),
    rings: shape.rings?.map(r => r.map(move)),
    subs: shape.subs && translateSubs(shape.subs, dx, dy),
  };
}

/** A shape rebuilt from its node lists. It becomes a bezier, so its nodes can be edited. */
export function asBezier(shape: Shape, subs: Subpath[]): Shape {
  return { kind: 'bezier', pts: [], subs, stroke: shape.stroke, fill: shape.fill, width: shape.width };
}

/** The rectangle between two corner points, whichever way round they are. */
export function rectBetween(a: Point, b: Point) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

/** The rectangle spanned by a rect or ellipse's two corner points. */
export function boundingBox(shape: Shape) {
  return rectBetween(shape.pts[0], shape.pts[1]);
}

/** A shape's outline as nodes, whatever its kind. */
export function outlineOf(shape: Shape): Subpath[] {
  switch (shape.kind) {
    case 'bezier': return shape.subs!;
    case 'path': return shape.rings!.map(r => corners(r, true));
    case 'pen':
    case 'line': return [corners(shape.pts, false)];
    case 'rect': {
      const { x, y, w, h } = boundingBox(shape);
      return [corners([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], true)];
    }
    case 'ellipse': {
      const { x, y, w, h } = boundingBox(shape);
      return [ellipseSubpath(x, y, w, h)];
    }
  }
}

/** The area a shape covers, as polygons. Lines and tiny pen marks have none, so they give null. */
export function regionOf(shape: Shape): Region | null {
  switch (shape.kind) {
    case 'line':
      return null;
    case 'pen':
      return shape.pts.length >= 3 ? [shape.pts] : null;
    case 'path':
      return shape.rings ?? null;
    case 'bezier':
      return flatten(shape.subs!);
    case 'rect': {
      const { x, y, w, h } = boundingBox(shape);
      if (!w || !h) return null;
      return [[{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]];
    }
    case 'ellipse': {
      const { x, y, w, h } = boundingBox(shape);
      if (!w || !h) return null;
      return [Array.from({ length: ELLIPSE_STEPS }, (_, i) => {
        const angle = (2 * Math.PI * i) / ELLIPSE_STEPS;
        return { x: x + (w / 2) * (1 + Math.cos(angle)), y: y + (h / 2) * (1 + Math.sin(angle)) };
      })];
    }
  }
}

/** Points along each subpath, including ones too short to enclose an area. */
export function flattenOpen(subs: Subpath[]): Point[][] {
  return subs.map(sub => flatten([sub])?.flat() ?? sub.nodes);
}

/**
 * The shapes after combining the picked ones into a single path, styled like the lowest pick.
 * Returns null when nothing would be left.
 */
export function combineShapes(shapes: Shape[], picked: number[], op: BooleanOp): Shape[] | null {
  const rings = booleanOp(picked.map(i => regionOf(shapes[i])!), op);
  if (!rings.length) return null;
  const base = shapes[picked[0]];
  const next = shapes.filter((_, i) => !picked.includes(i));
  // Nothing below the lowest pick was removed, so its index is still right.
  next.splice(picked[0], 0, { kind: 'path', pts: [], rings, stroke: base.stroke, fill: base.fill, width: base.width });
  return next;
}
