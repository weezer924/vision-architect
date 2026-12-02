import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js';
import type { Graph } from '../core/types';

export const NODE_W = 200;
export const NODE_H = 52;

export type Placed = { id: string; x: number; y: number; width: number; height: number; parent?: string; isGroup: boolean };

const elk = new ELK();

/** Position nodes left to right along dependencies, with each VPC drawn as a box around its resources. */
export async function layout(graph: Graph): Promise<Placed[]> {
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

/** Nodes drawn as boxes around other nodes. */
export function groupIds(graph: Graph): Set<string> {
  const ids = new Set(graph.nodes.map((n) => n.parent).filter((p): p is string => !!p));
  for (const n of graph.nodes) if (n.kind === 'workspace') ids.add(n.address);
  return ids;
}

/** An edge from a node to the box it sits in only says "is inside it", which the box already shows. */
export function visibleEdges(graph: Graph, parentOf = new Map(graph.nodes.map((n) => [n.address, n.parent]))) {
  return graph.edges.filter((e) => parentOf.get(e.from) !== e.to && parentOf.get(e.to) !== e.from);
}
