/**
 * Editing the nodes of a shape. A node is named by a key of the form "shape,subpath,node", so a
 * selection of nodes survives as a list of strings.
 */
import { Point } from './boolean';
import { PathNode, Subpath, translateSubs } from './path';
import { Shape, asBezier, outlineOf } from './shape';

export function nodeKey(shape: number, sub: number, node: number): string {
  return `${shape},${sub},${node}`;
}

/** The shape, subpath and node indices a key names. */
export function parseNodeKey(key: string): [number, number, number] {
  return key.split(',').map(Number) as [number, number, number];
}

/** Every node of the selected shapes, each with its handles only if the node itself is selected. */
export function nodeViewsOf(shapes: Shape[], selectedShapes: number[], selectedKeys: string[]) {
  const chosen = new Set(selectedKeys);
  return selectedShapes.flatMap(s => outlineOf(shapes[s]).flatMap((sub, j) => sub.nodes.map((node, k) => {
    const key = nodeKey(s, j, k);
    const handles = chosen.has(key)
      ? (['in', 'out'] as const).flatMap(side => (node[side] ? [{ side, ...node[side]! }] : []))
      : [];
    return { key, x: node.x, y: node.y, on: chosen.has(key), handles };
  })));
}

/** A node moved by (dx, dy), its handles with it. */
export function moveNode(node: PathNode, dx: number, dy: number): PathNode {
  return translateSubs([{ closed: false, nodes: [node] }], dx, dy)[0].nodes[0];
}

/** Both handles present and pointing opposite ways. */
export function isSmooth(node: PathNode): boolean {
  if (!node.in || !node.out) return false;
  const a = Math.atan2(node.in.y - node.y, node.in.x - node.x);
  const b = Math.atan2(node.out.y - node.y, node.out.x - node.x);
  return Math.abs(Math.abs(a - b) - Math.PI) < 0.02;
}

/**
 * Moves one curve handle by (dx, dy). With `keepSmooth`, the opposite handle turns to stay in line
 * with it and keeps its length, so a smooth node stays smooth.
 */
export function dragHandle(node: PathNode, side: 'in' | 'out', dx: number, dy: number, keepSmooth: boolean): PathNode {
  const other = side === 'in' ? 'out' : 'in';
  const next: PathNode = { ...node, [side]: { x: node[side]!.x + dx, y: node[side]!.y + dy } };
  if (!keepSmooth) return next;

  const handle = next[side]!;
  const opposite = node[other]!;
  const handleLength = Math.hypot(handle.x - node.x, handle.y - node.y);
  const oppositeLength = Math.hypot(opposite.x - node.x, opposite.y - node.y);
  if (handleLength) {
    next[other] = {
      x: node.x - ((handle.x - node.x) / handleLength) * oppositeLength,
      y: node.y - ((handle.y - node.y) / handleLength) * oppositeLength,
    };
  }
  return next;
}

/** Applies `fn` to the nodes named by `keys`. A shape touched this way becomes a bezier. */
export function mapNodes(
  shapes: Shape[],
  keys: string[],
  fn: (node: PathNode, sub: Subpath, index: number) => PathNode,
): Shape[] {
  const chosen = new Set(keys);
  const touched = new Set(keys.map(key => parseNodeKey(key)[0]));
  return shapes.map((shape, s) => {
    if (!touched.has(s)) return shape;
    const subs = outlineOf(shape).map((sub, j) => ({
      closed: sub.closed,
      nodes: sub.nodes.map((node, k) => (chosen.has(nodeKey(s, j, k)) ? fn(node, sub, k) : node)),
    }));
    return asBezier(shape, subs);
  });
}

/**
 * Adds a node where the outline of shape `s` passes closest to `point`, splitting that segment
 * without changing how it looks. Returns null if the outline is further away than `tolerance`.
 */
export function insertNode(
  shapes: Shape[], s: number, point: Point, tolerance: number,
): { shapes: Shape[]; key: string } | null {
  const outline = outlineOf(shapes[s]);
  let best = { distance: Infinity, j: 0, k: 0, t: 0 };
  outline.forEach((sub, j) => {
    const count = sub.closed && sub.nodes.length > 1 ? sub.nodes.length : sub.nodes.length - 1;
    for (let k = 0; k < count; k++) {
      const a = sub.nodes[k], b = sub.nodes[(k + 1) % sub.nodes.length];
      const t = nearestT(a, b, point);
      const p = splitSegment(a, b, t)[1];
      const distance = Math.hypot(p.x - point.x, p.y - point.y);
      if (distance < best.distance) best = { distance, j, k, t };
    }
  });
  // At either end of a segment there is a node already.
  if (best.distance > tolerance || best.t < 1e-3 || best.t > 1 - 1e-3) return null;

  const { j, k, t } = best;
  const subs = outline.map((sub, i) => {
    if (i !== j) return sub;
    const nodes = [...sub.nodes];
    const end = (k + 1) % nodes.length;
    const [a, mid, b] = splitSegment(nodes[k], nodes[end], t);
    nodes[k] = a;
    nodes[end] = b;
    nodes.splice(k + 1, 0, mid);
    return { closed: sub.closed, nodes };
  });
  return {
    shapes: shapes.map((shape, i) => (i === s ? asBezier(shape, subs) : shape)),
    key: nodeKey(s, j, k + 1),
  };
}

/** The segment from `a` to `b` cut at `t`: its start, the new node and its end, handles adjusted. */
function splitSegment(a: PathNode, b: PathNode, t: number): [PathNode, PathNode, PathNode] {
  const mix = (p: Point, q: Point) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  if (!a.out && !b.in) return [a, mix(a, b), b];
  const c1 = a.out ?? a, c2 = b.in ?? b;
  const p = mix(a, c1), q = mix(c1, c2), r = mix(c2, b);
  const left = mix(p, q), right = mix(q, r);
  return [{ ...a, out: p }, { ...mix(left, right), in: left, out: right }, { ...b, in: r }];
}

/** Where on the segment from `a` to `b` (0 to 1) it comes closest to `point`. */
function nearestT(a: PathNode, b: PathNode, point: Point): number {
  if (!a.out && !b.in) {
    const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy;
    return length2 ? Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length2)) : 0;
  }
  const distance = (t: number) => {
    const p = splitSegment(a, b, t)[1];
    return Math.hypot(p.x - point.x, p.y - point.y);
  };
  // Coarse samples first, then narrow in around the best one.
  const samples = 64;
  let best = 0;
  for (let i = 1; i <= samples; i++) if (distance(i / samples) < distance(best)) best = i / samples;
  for (let step = 1 / samples; step > 1e-6; step /= 2) {
    for (const t of [best - step, best + step]) {
      if (t >= 0 && t <= 1 && distance(t) < distance(best)) best = t;
    }
  }
  return best;
}

/**
 * Deletes the nodes named by `keys`. A subpath left with fewer than two nodes goes, and so does a
 * shape left with no subpaths. `keptIndices` lists the old index of each shape that survived.
 */
export function deleteNodes(shapes: Shape[], keys: string[]): { shapes: Shape[]; keptIndices: number[] } {
  const chosen = new Set(keys);
  const touched = new Set(keys.map(key => parseNodeKey(key)[0]));
  const keptIndices: number[] = [];
  const next = shapes.flatMap((shape, s) => {
    let out = shape;
    if (touched.has(s)) {
      const subs = outlineOf(shape)
        .map((sub, j) => ({ closed: sub.closed, nodes: sub.nodes.filter((_, k) => !chosen.has(nodeKey(s, j, k))) }))
        .filter(sub => sub.nodes.length >= 2);
      if (!subs.length) return [];
      out = asBezier(shape, subs);
    }
    keptIndices.push(s);
    return [out];
  });
  return { shapes: next, keptIndices };
}
