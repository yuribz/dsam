/**
 * Bezier paths: what every shape turns into once its nodes are edited.
 *
 * A path is a list of subpaths, each a chain of nodes. Handles are absolute positions; the segment
 * between two nodes is a cubic curve if either end has a handle facing it, and straight otherwise.
 */
import { Point, Region } from './boolean';

export interface PathNode extends Point { in?: Point; out?: Point }
export interface Subpath { nodes: PathNode[]; closed: boolean }

/** How many straight edges stand in for one curved segment in boolean operations. */
const CURVE_STEPS = 32;
/** Handle length, as a fraction of the radius, that makes four curves look like an ellipse. */
const KAPPA = 0.5522847498;

const num = (n: number) => +n.toFixed(3);
const at = (p: Point) => `${num(p.x)} ${num(p.y)}`;

export function corners(pts: Point[], closed: boolean): Subpath {
  return { closed, nodes: pts.map(p => ({ x: p.x, y: p.y })) };
}

export function ellipseSubpath(x: number, y: number, w: number, h: number): Subpath {
  const rx = w / 2, ry = h / 2, cx = x + rx, cy = y + ry;
  const kx = rx * KAPPA, ky = ry * KAPPA;
  return {
    closed: true,
    nodes: [
      { x: cx + rx, y: cy, in: { x: cx + rx, y: cy - ky }, out: { x: cx + rx, y: cy + ky } },
      { x: cx, y: cy + ry, in: { x: cx + kx, y: cy + ry }, out: { x: cx - kx, y: cy + ry } },
      { x: cx - rx, y: cy, in: { x: cx - rx, y: cy + ky }, out: { x: cx - rx, y: cy - ky } },
      { x: cx, y: cy - ry, in: { x: cx - kx, y: cy - ry }, out: { x: cx + kx, y: cy - ry } },
    ],
  };
}

function segments(sub: Subpath): [PathNode, PathNode][] {
  const n = sub.nodes;
  const out: [PathNode, PathNode][] = [];
  for (let i = 0; i + 1 < n.length; i++) out.push([n[i], n[i + 1]]);
  if (sub.closed && n.length > 1) out.push([n[n.length - 1], n[0]]);
  return out;
}

/** The `d` attribute of an SVG path. */
export function pathD(subs: Subpath[]): string {
  return subs.filter(s => s.nodes.length).map(sub => {
    let d = `M ${at(sub.nodes[0])}`;
    for (const [a, b] of segments(sub)) {
      d += a.out || b.in ? ` C ${at(a.out ?? a)} ${at(b.in ?? b)} ${at(b)}` : ` L ${at(b)}`;
    }
    return sub.closed ? d + ' Z' : d;
  }).join(' ');
}

/** Reads back what `pathD` writes: absolute M, L, C and Z only. */
export function parsePathD(d: string): Subpath[] {
  const subs: Subpath[] = [];
  let sub: Subpath | null = null;
  for (const [, cmd, args] of d.matchAll(/([MLCZ])([^MLCZ]*)/g)) {
    const v = args.match(/-?[\d.]+/g)?.map(Number) ?? [];
    if (cmd === 'M' && v.length >= 2) {
      sub = { closed: false, nodes: [{ x: v[0], y: v[1] }] };
      subs.push(sub);
    } else if (!sub) {
      continue;
    } else if (cmd === 'L' && v.length >= 2) {
      sub.nodes.push({ x: v[0], y: v[1] });
    } else if (cmd === 'C' && v.length >= 6) {
      const prev = sub.nodes[sub.nodes.length - 1];
      const c1 = { x: v[0], y: v[1] };
      const c2 = { x: v[2], y: v[3] };
      const end: PathNode = { x: v[4], y: v[5] };
      // A control point sitting on its node is how a missing handle is written.
      if (at(c1) !== at(prev)) prev.out = c1;
      if (at(c2) !== at(end)) end.in = c2;
      sub.nodes.push(end);
    } else if (cmd === 'Z') {
      sub.closed = true;
      // The closing segment is written out, so its end repeats the first node.
      const first = sub.nodes[0];
      const last = sub.nodes[sub.nodes.length - 1];
      if (sub.nodes.length > 1 && at(first) === at(last)) {
        sub.nodes.pop();
        if (last.in) first.in = last.in;
      }
    }
  }
  return subs;
}

/** The area inside the path, as polygons, or null if it doesn't enclose any. */
export function flatten(subs: Subpath[]): Region | null {
  const rings: Region = [];
  for (const sub of subs) {
    if (!sub.nodes.length) continue;
    const ring: Point[] = [{ x: sub.nodes[0].x, y: sub.nodes[0].y }];
    for (const [a, b] of segments(sub)) {
      if (!a.out && !b.in) {
        ring.push({ x: b.x, y: b.y });
        continue;
      }
      const c1 = a.out ?? a, c2 = b.in ?? b;
      for (let k = 1; k <= CURVE_STEPS; k++) {
        const t = k / CURVE_STEPS, u = 1 - t;
        ring.push({
          x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
          y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
        });
      }
    }
    if (sub.closed && ring.length > 1) ring.pop();
    if (ring.length >= 3) rings.push(ring);
  }
  return rings.length ? rings : null;
}

export function translateSubs(subs: Subpath[], dx: number, dy: number): Subpath[] {
  const move = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
  return subs.map(sub => ({
    closed: sub.closed,
    nodes: sub.nodes.map(n => ({ ...move(n), in: n.in && move(n.in), out: n.out && move(n.out) })),
  }));
}

/** Gives a node handles in line with its neighbours. */
export function smoothNode(sub: Subpath, i: number): PathNode {
  const n = sub.nodes, len = n.length, p = n[i];
  const prev = i > 0 || sub.closed ? n[(i + len - 1) % len] : null;
  const next = i < len - 1 || sub.closed ? n[(i + 1) % len] : null;
  const from = prev ?? p, to = next ?? p;
  const span = Math.hypot(to.x - from.x, to.y - from.y);
  if (!span) return p;
  const ux = (to.x - from.x) / span, uy = (to.y - from.y) / span;
  const handle = (q: Point, sign: number) => {
    const d = (Math.hypot(q.x - p.x, q.y - p.y) / 3) * sign;
    return { x: p.x + ux * d, y: p.y + uy * d };
  };
  return { x: p.x, y: p.y, in: prev ? handle(prev, -1) : undefined, out: next ? handle(next, 1) : undefined };
}
