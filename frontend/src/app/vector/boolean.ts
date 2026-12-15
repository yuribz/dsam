/**
 * Boolean operations on polygons, with no dependencies.
 *
 * A region is a list of closed rings filled with the even-odd rule, so holes are just more rings.
 * The method: cut every edge wherever it touches another edge, keep the pieces that have the
 * result on exactly one side, then join those pieces back into rings.
 * Curves must be flattened to polygons first.
 */
export interface Point { x: number; y: number }
export type Ring = Point[];
export type Region = Ring[];
export type BooleanOp = 'union' | 'subtract' | 'intersect' | 'exclude';

/** Points closer than 1/GRID are treated as the same point. */
const GRID = 1000;
/** How far to each side of an edge we look to see whether the result is there. */
const PROBE = 1e-4;
const EPS = 1e-9;

const snap = (p: Point): Point => ({ x: Math.round(p.x * GRID) / GRID, y: Math.round(p.y * GRID) / GRID });
const key = (p: Point) => `${p.x},${p.y}`;

interface Edge { a: Point; b: Point; cuts: { t: number; p: Point }[] }

/**
 * Combines the regions. For 'subtract', everything after the first is removed from the first.
 * For 'exclude', the result is what is covered an odd number of times.
 */
export function booleanOp(regions: Region[], op: BooleanOp): Region {
  const edges: Edge[] = [];
  const ringsOfEdges: Edge[][][] = regions.map(region =>
    region.map(ring => {
      const list: Edge[] = [];
      for (let i = 0; i < ring.length; i++) {
        const a = snap(ring[i]);
        const b = snap(ring[(i + 1) % ring.length]);
        if (key(a) === key(b)) continue;
        const edge = { a, b, cuts: [] };
        list.push(edge);
        edges.push(edge);
      }
      return list;
    }),
  );

  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) cut(edges[i], edges[j]);
  }

  // The same rings again, now with a vertex at every cut, so tests and pieces agree exactly.
  const split: Region[] = ringsOfEdges.map(region =>
    region.map(ring => ring.flatMap(e => [e.a, ...e.cuts.sort((m, n) => m.t - n.t).map(c => c.p)])),
  );

  const covered = (p: Point): boolean => {
    const hits = split.map(region => inside(p, region));
    switch (op) {
      case 'union': return hits.some(Boolean);
      case 'intersect': return hits.every(Boolean);
      case 'subtract': return hits[0] && !hits.slice(1).some(Boolean);
      case 'exclude': return hits.filter(Boolean).length % 2 === 1;
    }
  };

  // Keep each boundary piece once, pointing so that the result is on its left.
  const seen = new Set<string>();
  const outgoing = new Map<string, { a: Point; b: Point }[]>();
  for (const region of split) {
    for (const ring of region) {
      for (let i = 0; i < ring.length; i++) {
        let a = ring[i];
        let b = ring[(i + 1) % ring.length];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < EPS) continue;
        const id = key(a) < key(b) ? `${key(a)}|${key(b)}` : `${key(b)}|${key(a)}`;
        if (seen.has(id)) continue;
        seen.add(id);

        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const nx = (-(b.y - a.y) / len) * PROBE;
        const ny = ((b.x - a.x) / len) * PROBE;
        const left = covered({ x: mx + nx, y: my + ny });
        const right = covered({ x: mx - nx, y: my - ny });
        if (left === right) continue;
        if (right) [a, b] = [b, a];

        const list = outgoing.get(key(a));
        if (list) list.push({ a, b });
        else outgoing.set(key(a), [{ a, b }]);
      }
    }
  }

  // Walk the pieces into closed rings.
  const result: Region = [];
  for (const list of outgoing.values()) {
    while (list.length) {
      let edge = list.pop();
      const ring: Ring = [];
      while (edge) {
        ring.push(edge.a);
        edge = outgoing.get(key(edge.b))?.pop();
      }
      const tidy = dropStraightPoints(ring);
      if (tidy.length >= 3) result.push(tidy);
    }
  }
  return result;
}

/** Records where two edges touch: crossings, T-junctions and overlapping stretches. */
function cut(e: Edge, f: Edge) {
  const r = { x: e.b.x - e.a.x, y: e.b.y - e.a.y };
  const s = { x: f.b.x - f.a.x, y: f.b.y - f.a.y };
  const q = { x: f.a.x - e.a.x, y: f.a.y - e.a.y };
  const denom = r.x * s.y - r.y * s.x;

  if (Math.abs(denom) > EPS) {
    const t = (q.x * s.y - q.y * s.x) / denom;
    const u = (q.x * r.y - q.y * r.x) / denom;
    if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return;
    const p = snap({ x: e.a.x + r.x * t, y: e.a.y + r.y * t });
    addCut(e, t, p);
    addCut(f, u, p);
    return;
  }

  // Parallel. Only edges on the same line can touch.
  if (Math.abs(q.x * r.y - q.y * r.x) / Math.hypot(r.x, r.y) > 1 / GRID) return;
  const along = (edge: Edge, p: Point) => {
    const dx = edge.b.x - edge.a.x;
    const dy = edge.b.y - edge.a.y;
    return ((p.x - edge.a.x) * dx + (p.y - edge.a.y) * dy) / (dx * dx + dy * dy);
  };
  for (const p of [f.a, f.b]) addCut(e, along(e, p), p);
  for (const p of [e.a, e.b]) addCut(f, along(f, p), p);
}

function addCut(edge: Edge, t: number, p: Point) {
  if (t <= 0 || t >= 1 || key(p) === key(edge.a) || key(p) === key(edge.b)) return;
  edge.cuts.push({ t, p });
}

/** Even-odd point-in-region test. */
function inside(p: Point, region: Region): boolean {
  let result = false;
  for (const ring of region) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i];
      const b = ring[j];
      if (a.y > p.y !== b.y > p.y && p.x < a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x)) result = !result;
    }
  }
  return result;
}

/** Removes vertices left over in the middle of straight stretches. */
function dropStraightPoints(ring: Ring): Ring {
  return ring.filter((p, i) => {
    const a = ring[(i + ring.length - 1) % ring.length];
    const b = ring[(i + 1) % ring.length];
    const cross = (p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x);
    const dot = (p.x - a.x) * (b.x - p.x) + (p.y - a.y) * (b.y - p.y);
    return Math.abs(cross) > 1e-6 || dot < 0;
  });
}
