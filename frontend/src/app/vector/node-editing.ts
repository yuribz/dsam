/**
 * Editing the nodes of a shape. A node is named by a key of the form "shape,subpath,node", so a
 * selection of nodes survives as a list of strings.
 */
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
