import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js';
import type { Graph } from '../core/types';

export const NODE_W = 200;
export const NODE_H = 52;

export type Placed = { id: string; x: number; y: number; width: number; height: number; parent?: string; isGroup: boolean };

const elk = new ELK();

/** Position nodes left to right along dependencies, with each VPC drawn as a box around its resources. */
export async function layout(graph: Graph): Promise<Placed[]> {
  if (graph.nodes.some((n) => n.kind === 'tier')) return tierGrid(graph);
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

/** Architecture view: one box per tier in reading order, four to a row, cards stacked inside. */
function tierGrid(graph: Graph): Placed[] {
  const PAD = 16, TOP = 44, GAP = 14, BETWEEN = 64, PER_ROW = 4;
  const tiers = graph.nodes.filter((n) => n.kind === 'tier');
  const placed: Placed[] = [];
  let y = 0;
  for (let r = 0; r < tiers.length; r += PER_ROW) {
    const row = tiers.slice(r, r + PER_ROW).map((t) => ({ id: t.address, cards: graph.nodes.filter((n) => n.parent === t.address) }));
    const height = TOP + PAD + Math.max(...row.map((t) => t.cards.length)) * (NODE_H + GAP) - GAP;
    row.forEach((t, i) => {
      placed.push({ id: t.id, x: i * (NODE_W + PAD * 2 + BETWEEN), y, width: NODE_W + PAD * 2, height, isGroup: true });
      t.cards.forEach((c, j) => placed.push({ id: c.address, x: PAD, y: TOP + j * (NODE_H + GAP), width: NODE_W, height: NODE_H, parent: t.id, isGroup: false }));
    });
    y += height + BETWEEN;
  }
  return placed;
}

/** Nodes drawn as boxes around other nodes. */
export function groupIds(graph: Graph): Set<string> {
  return new Set(graph.nodes.map((n) => n.parent).filter((p): p is string => !!p));
}

/** An edge from a node to the box it sits in only says "is inside it", which the box already shows. */
export function visibleEdges(graph: Graph, parentOf = new Map(graph.nodes.map((n) => [n.address, n.parent]))) {
  return graph.edges.filter((e) => parentOf.get(e.from) !== e.to && parentOf.get(e.to) !== e.from);
}
