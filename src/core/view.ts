import type { Edge, Graph, ResourceNode } from './types';

const isWorkspace = (n: ResourceNode) => n.kind === 'workspace';
const workspaceOf = (graph: Graph) => {
  const byId = new Map(graph.nodes.map((n) => [n.address, n]));
  return (address: string): string | undefined => {
    const n = byId.get(address);
    return n ? (isWorkspace(n) ? n.address : n.parent) : undefined;
  };
};

export function workspaces(graph: Graph): ResourceNode[] {
  return graph.nodes.filter(isWorkspace);
}

/** The graph without the given workspaces: their box, everything inside, and every link to or from them. */
export function withoutWorkspaces(graph: Graph, hidden: ReadonlySet<string>): Graph {
  if (hidden.size === 0) return graph;
  const gone = new Set(graph.nodes.filter((n) => hidden.has(n.address) || (n.parent && hidden.has(n.parent))).map((n) => n.address));
  return { nodes: graph.nodes.filter((n) => !gone.has(n.address)), edges: graph.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to)) };
}

/** One node per workspace, one edge per pair of workspaces that are linked, with how many links. */
export function overview(graph: Graph): Graph {
  const ws = workspaceOf(graph);
  return { nodes: workspaces(graph), edges: collapse(graph.edges, ws, () => true) };
}

/** One workspace opened up, with the workspaces it is linked to shown closed around it. */
export function focusOn(graph: Graph, workspace: string): Graph {
  const ws = workspaceOf(graph);
  const inside = (address: string) => ws(address) === workspace;
  const internal = graph.edges.filter((e) => inside(e.from) && inside(e.to) && e.from !== workspace && e.to !== workspace);
  const outgoing = graph.edges.filter((e) => inside(e.from) && !inside(e.to)).map((e) => ({ from: e.from, to: ws(e.to)! }));
  const incoming = collapse(graph.edges, ws, (from, to) => to === workspace && from !== workspace);
  const edges = dedupe([...internal, ...outgoing, ...incoming]);
  const neighbours = new Set(edges.flatMap((e) => [e.from, e.to]).filter((a) => a.startsWith('workspace:') && a !== workspace));
  const nodes = graph.nodes.filter((n) => n.address === workspace || n.parent === workspace || neighbours.has(n.address));
  return { nodes, edges };
}

function collapse(edges: Edge[], ws: (a: string) => string | undefined, keep: (from: string, to: string) => boolean): Edge[] {
  const counts = new Map<string, Edge>();
  for (const e of edges) {
    const from = ws(e.from);
    const to = ws(e.to);
    if (!from || !to || from === to || !keep(from, to)) continue;
    const key = `${from}->${to}`;
    const prev = counts.get(key);
    counts.set(key, { from, to, count: (prev?.count ?? 0) + 1 });
  }
  return [...counts.values()];
}

function dedupe(edges: Edge[]): Edge[] {
  const seen = new Map<string, Edge>();
  for (const e of edges) {
    const key = `${e.from}->${e.to}`;
    const prev = seen.get(key);
    seen.set(key, prev ? { ...e, count: (prev.count ?? 1) + (e.count ?? 1) } : e);
  }
  return [...seen.values()];
}
