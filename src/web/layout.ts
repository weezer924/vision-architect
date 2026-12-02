import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js';
import type { Graph } from '../core/types';

export const NODE_W = 200;
export const NODE_H = 52;

export type Placed = { id: string; x: number; y: number; width: number; height: number; parent?: string; isGroup: boolean };

const elk = new ELK();

/** Position nodes left to right along dependencies, with each VPC drawn as a box around its resources. */
export async function layout(graph: Graph): Promise<Placed[]> {
  if (graph.nodes.some((n) => n.kind === 'boundary')) return boundaryLayout(graph);
  const groups = groupIds(graph);
  const parentOf = new Map(graph.nodes.map((n) => [n.address, n.parent]));
  const leaf = (id: string): ElkNode => ({ id, width: NODE_W, height: NODE_H });
  const children = graph.nodes.filter((n) => !n.parent && !groups.has(n.address)).map((n) => leaf(n.address));
  for (const g of groups) {
    children.push({
      id: g,
      layoutOptions: { 'elk.padding': '[top=44,left=16,bottom=16,right=16]' },
      children: graph.nodes.filter((n) => n.parent === g).map((n) => leaf(n.address)),
    });
  }
  const result = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.layered.spacing.nodeNodeBetweenLayers': '56',
      'elk.spacing.nodeNode': '18',
    },
    children,
    edges: visibleEdges(graph, parentOf).map((e, i) => ({ id: `e${i}`, sources: [e.from], targets: [e.to] })),
  });

  const placed: Placed[] = [];
  for (const n of result.children ?? []) {
    const isGroup = groups.has(n.id);
    placed.push({ id: n.id, x: n.x ?? 0, y: n.y ?? 0, width: n.width ?? NODE_W, height: n.height ?? NODE_H, isGroup });
    for (const c of n.children ?? []) placed.push({ id: c.id, x: c.x ?? 0, y: c.y ?? 0, width: NODE_W, height: NODE_H, parent: n.id, isGroup: false });
  }
  return placed;
}

export const ICON_W = 116;
export const ICON_H = 104;

/** Architecture view: boundaries as nested boxes, each holding its inner boxes on the left and a grid of cards. */
function boundaryLayout(graph: Graph): Placed[] {
  const PAD = 20, TOP = 48, GAP = 18;
  const pack = (id: string | undefined): { width: number; height: number; inside: Placed[] } => {
    const kids = graph.nodes.filter((n) => n.parent === id && (id || n.kind === 'boundary'));
    const inside: Placed[] = [];
    let x = PAD;
    let tall = 0;
    for (const box of kids.filter((n) => n.kind === 'boundary')) {
      const p = pack(box.address);
      inside.push({ id: box.address, x, y: TOP, width: p.width, height: p.height, parent: id, isGroup: true }, ...p.inside);
      x += p.width + GAP * 2;
      tall = Math.max(tall, p.height);
    }
    const cards = kids.filter((n) => n.kind !== 'boundary');
    const cols = Math.max(1, cards.length <= 3 ? cards.length : Math.ceil(Math.sqrt(cards.length * 1.5)));
    cards.forEach((c, i) =>
      inside.push({ id: c.address, x: x + (i % cols) * (ICON_W + GAP), y: TOP + Math.floor(i / cols) * (ICON_H + GAP), width: ICON_W, height: ICON_H, parent: id, isGroup: false }),
    );
    const rows = Math.ceil(cards.length / cols);
    const right = cards.length ? x + cols * (ICON_W + GAP) - GAP : x - GAP * 2;
    return { width: right + PAD, height: TOP + Math.max(tall, rows * (ICON_H + GAP) - GAP) + PAD, inside };
  };
  return pack(undefined).inside;
}

/** Nodes drawn as boxes around other nodes. */
export function groupIds(graph: Graph): Set<string> {
  return new Set(graph.nodes.map((n) => n.parent).filter((p): p is string => !!p));
}

/** An edge from a node to the box it sits in only says "is inside it", which the box already shows. */
export function visibleEdges(graph: Graph, parentOf = new Map(graph.nodes.map((n) => [n.address, n.parent]))) {
  return graph.edges.filter((e) => parentOf.get(e.from) !== e.to && parentOf.get(e.to) !== e.from);
}
