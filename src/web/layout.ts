import ELK, { type ElkExtendedEdge, type ElkNode } from 'elkjs/lib/elk.bundled.js';
import type { Graph } from '../core/types';

export const NODE_W = 200;
export const NODE_H = 52;

/** A link drawn along a route the layout chose, so that it goes around nodes instead of through them. */
export type Route = { path: string; labelX: number; labelY: number };
export type Layout = { placed: Placed[]; routes: Record<string, Route> };
export type Placed = { id: string; x: number; y: number; width: number; height: number; parent?: string; isGroup: boolean };

const elk = new ELK();

/**
 * Position nodes left to right along dependencies, with each VPC drawn as a box around its resources.
 * Links are routed at right angles in the gaps between nodes, so none of them runs through a card.
 */
export async function layout(graph: Graph): Promise<Layout> {
  if (graph.nodes.some((n) => n.kind === 'boundary')) return boundaryLayout(graph);
  const groups = groupIds(graph);
  const parentOf = new Map(graph.nodes.map((n) => [n.address, n.parent]));
  const leaf = (id: string): ElkNode => ({ id, width: NODE_W, height: NODE_H });
  const children = graph.nodes.filter((n) => !n.parent && !groups.has(n.address)).map((n) => leaf(n.address));
  for (const g of groups) {
    children.push({
      id: g,
      layoutOptions: { 'elk.padding': '[top=44,left=20,bottom=20,right=20]' },
      children: graph.nodes.filter((n) => n.parent === g).map((n) => leaf(n.address)),
    });
  }
  const ids = new Set<string>();
  const edges = visibleEdges(graph, parentOf)
    .map((e) => ({ id: `${e.from}->${e.to}`, sources: [e.from], targets: [e.to] }))
    .filter((e) => !ids.has(e.id) && !!ids.add(e.id));
  const result = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.json.edgeCoords': 'ROOT',
      // Links into the same card share one entry point, so a busy resource gets one trunk, not a fan.
      'elk.layered.mergeEdges': 'true',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
      'elk.layered.spacing.nodeNodeBetweenLayers': '72',
      'elk.layered.spacing.edgeNodeBetweenLayers': '20',
      'elk.layered.spacing.edgeEdgeBetweenLayers': '8',
      'elk.spacing.nodeNode': '22',
      'elk.spacing.edgeNode': '16',
      'elk.spacing.edgeEdge': '8',
    },
    children,
    edges,
  });

  const placed: Placed[] = [];
  for (const n of result.children ?? []) {
    const isGroup = groups.has(n.id);
    placed.push({ id: n.id, x: n.x ?? 0, y: n.y ?? 0, width: n.width ?? NODE_W, height: n.height ?? NODE_H, isGroup });
    for (const c of n.children ?? []) placed.push({ id: c.id, x: c.x ?? 0, y: c.y ?? 0, width: NODE_W, height: NODE_H, parent: n.id, isGroup: false });
  }
  const routes: Record<string, Route> = {};
  for (const e of (result.edges ?? []) as ElkExtendedEdge[]) {
    const points = (e.sections ?? []).flatMap((s) => [s.startPoint, ...(s.bendPoints ?? []), s.endPoint]);
    if (points.length > 1) routes[e.id] = toRoute(points, 0, 0);
  }
  return { placed, routes };
}

export const ICON_W = 116;
export const ICON_H = 104;

const GRID_GAP = 18;
type Point = { x: number; y: number };
type Size = { width: number; height: number };

/**
 * Architecture view: boundaries as nested boxes, links routed at right angles around the icons.
 * With several workspaces, each one is laid out on its own and the boxes are then arranged top to
 * bottom along the links between them, so the diagram grows wide rather than into one tall column.
 */
async function boundaryLayout(graph: Graph): Promise<Layout> {
  const parentOf = new Map(graph.nodes.map((n) => [n.address, n.parent]));
  const isBox = new Set(graph.nodes.filter((n) => n.kind === 'boundary').map((n) => n.address));
  const roots = graph.nodes.filter((n) => !n.parent).map((n) => n.address);

  const run = async (top: string[], edges: Graph['edges'], direction: 'RIGHT' | 'DOWN', fixed = new Map<string, Size>()) => {
    const linked = new Set(edges.flatMap((e) => [e.from, e.to]));
    const grids = new Map<string, string[]>();
    const toElk = (id: string): ElkNode => {
      if (fixed.has(id)) return { id, ...fixed.get(id)! };
      if (!isBox.has(id)) return { id, width: ICON_W, height: ICON_H };
      const kids = graph.nodes.filter((n) => n.parent === id).map((n) => n.address);
      // Icons with no link would all land in one tall column: hand them to the layout as one block and
      // arrange them in a grid inside it afterwards.
      const loose = kids.filter((k) => !isBox.has(k) && !fixed.has(k) && !linked.has(k));
      const children = kids.filter((k) => loose.length < 2 || !loose.includes(k)).map(toElk);
      if (loose.length >= 2) {
        const cols = Math.ceil(Math.sqrt(loose.length));
        const rows = Math.ceil(loose.length / cols);
        grids.set(`grid:${id}`, loose);
        children.push({ id: `grid:${id}`, width: cols * (ICON_W + GRID_GAP) - GRID_GAP, height: rows * (ICON_H + GRID_GAP) - GRID_GAP });
      }
      return children.length ? { id, layoutOptions: { 'elk.padding': '[top=48,left=22,bottom=22,right=22]' }, children } : { id, width: 150, height: 90 };
    };
    const result = await elk.layout({
      id: 'root',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': direction,
        'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
        'elk.edgeRouting': 'ORTHOGONAL',
        'elk.json.edgeCoords': 'ROOT',
        'elk.layered.spacing.nodeNodeBetweenLayers': '64',
        'elk.layered.spacing.edgeNodeBetweenLayers': '22',
        'elk.spacing.nodeNode': '30',
        'elk.spacing.edgeNode': '22',
        'elk.spacing.edgeEdge': '12',
      },
      children: top.map(toElk),
      edges: edges.map((e) => ({ id: `${e.from}->${e.to}`, sources: [e.from], targets: [e.to] })),
    });
    const placed: Placed[] = [];
    const at = new Map<string, Point>(); // absolute position of each node
    const collect = (n: ElkNode, parent: string | undefined, ox: number, oy: number) => {
      const x = n.x ?? 0;
      const y = n.y ?? 0;
      const cards = grids.get(n.id);
      if (cards) {
        const cols = Math.ceil(Math.sqrt(cards.length));
        cards.forEach((id, i) => {
          const cx = x + (i % cols) * (ICON_W + GRID_GAP);
          const cy = y + Math.floor(i / cols) * (ICON_H + GRID_GAP);
          placed.push({ id, x: cx, y: cy, width: ICON_W, height: ICON_H, parent, isGroup: false });
          at.set(id, { x: ox + cx, y: oy + cy });
        });
        return;
      }
      placed.push({ id: n.id, x, y, width: n.width ?? ICON_W, height: n.height ?? ICON_H, parent, isGroup: isBox.has(n.id) });
      at.set(n.id, { x: ox + x, y: oy + y });
      for (const c of n.children ?? []) collect(c, n.id, ox + x, oy + y);
    };
    for (const n of result.children ?? []) collect(n, undefined, 0, 0);
    const lines = new Map<string, Point[]>();
    for (const e of (result.edges ?? []) as ElkExtendedEdge[]) {
      const points = (e.sections ?? []).flatMap((s) => [s.startPoint, ...(s.bendPoints ?? []), s.endPoint]);
      if (points.length > 1) lines.set(e.id, points);
    }
    return { placed, at, lines };
  };

  const units = [...isBox].filter((id) => id.startsWith('boundary:ws:'));
  if (units.length === 0) {
    const all = await run(roots, graph.edges, 'RIGHT');
    return { placed: all.placed, routes: Object.fromEntries([...all.lines].map(([id, points]) => [id, toRoute(points, 0, 0)])) };
  }

  if (isBox.has('boundary:outside')) units.push('boundary:outside');
  const unitOf = (id: string): string | undefined => (units.includes(id) ? id : parentOf.get(id) ? unitOf(parentOf.get(id)!) : undefined);
  const inner = new Map<string, Awaited<ReturnType<typeof run>>>();
  for (const u of units) inner.set(u, await run([u], graph.edges.filter((e) => e.from !== u && e.to !== u && unitOf(e.from) === u && unitOf(e.to) === u), 'RIGHT'));

  const sizes = new Map(units.map((u) => [u, { width: inner.get(u)!.placed[0].width, height: inner.get(u)!.placed[0].height }]));
  const outer = await run(roots, graph.edges.filter((e) => units.includes(e.from) && units.includes(e.to)), 'DOWN', sizes);

  const placed = [...outer.placed];
  const routes: Record<string, Route> = Object.fromEntries([...outer.lines].map(([id, points]) => [id, toRoute(points, 0, 0)]));
  for (const u of units) {
    const { placed: within, at, lines } = inner.get(u)!;
    placed.push(...within.slice(1));
    const dx = outer.at.get(u)!.x - at.get(u)!.x;
    const dy = outer.at.get(u)!.y - at.get(u)!.y;
    for (const [id, points] of lines) routes[id] = toRoute(points, dx, dy);
  }
  return { placed, routes };
}

/** Corners are rounded a little, so the eye can follow a line through a turn. */
const CORNER = 6;

function toRoute(points: Point[], dx: number, dy: number): Route {
  // Put the count on the longest straight stretch, where it is least likely to sit on a corner.
  const len = (k: number) => Math.hypot(points[k + 1].x - points[k].x, points[k + 1].y - points[k].y);
  let longest = 0;
  for (let i = 1; i < points.length - 1; i++) if (len(i) > len(longest)) longest = i;
  const p = points.map((q) => ({ x: q.x + dx, y: q.y + dy }));
  let path = `M${p[0].x} ${p[0].y}`;
  for (let i = 1; i < p.length - 1; i++) {
    const [a, b, c] = [p[i - 1], p[i], p[i + 1]];
    const r = Math.min(CORNER, Math.hypot(b.x - a.x, b.y - a.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2);
    const toward = (from: Point, to: Point) => {
      const d = Math.hypot(to.x - from.x, to.y - from.y) || 1;
      return { x: from.x + ((to.x - from.x) / d) * r, y: from.y + ((to.y - from.y) / d) * r };
    };
    const enter = toward(b, a);
    const leave = toward(b, c);
    path += ` L${enter.x} ${enter.y} Q${b.x} ${b.y} ${leave.x} ${leave.y}`;
  }
  path += ` L${p[p.length - 1].x} ${p[p.length - 1].y}`;
  return {
    path,
    labelX: (points[longest].x + points[longest + 1].x) / 2 + dx,
    labelY: (points[longest].y + points[longest + 1].y) / 2 + dy,
  };
}

/** Nodes drawn as boxes around other nodes. */
export function groupIds(graph: Graph): Set<string> {
  return new Set(graph.nodes.map((n) => n.parent).filter((p): p is string => !!p));
}

/** An edge from a node to the box it sits in only says "is inside it", which the box already shows. */
export function visibleEdges(graph: Graph, parentOf = new Map(graph.nodes.map((n) => [n.address, n.parent]))) {
  return graph.edges.filter((e) => parentOf.get(e.from) !== e.to && parentOf.get(e.to) !== e.from);
}
