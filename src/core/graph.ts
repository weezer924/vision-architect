import type { Edge, Graph, PlanJson, PlanResource, ResourceNode } from './types';

/**
 * Build the resource graph from plan JSON. One node per Terraform resource address,
 * so a node on the canvas can be edited and matched to a plan change.
 * Root module only: resources inside child modules are not shown.
 */
export function buildGraph(plan: PlanJson): Graph {
  const prior = managed(plan.prior_state?.values?.root_module?.resources);
  const planned = managed(plan.planned_values?.root_module?.resources);
  const config = (plan.configuration?.root_module?.resources ?? []).filter((r) => r.mode === 'managed');

  const nodes = new Map<string, ResourceNode>();
  const sensitive = new Map<string, Record<string, unknown>>();
  for (const r of [...planned, ...prior]) {
    sensitive.set(r.address, { ...sensitive.get(r.address), ...r.sensitive_values });
    // prior comes last: current values win over planned ones
    nodes.set(r.address, { address: r.address, type: r.type, name: r.name, attrs: publicValues(r), editable: {} });
  }

  const edges = new Map<string, Edge>();
  const addEdge = (from: string, to: string) => {
    if (from !== to && nodes.has(from) && nodes.has(to)) edges.set(`${from}->${to}`, { from, to });
  };

  const inConfig = new Set(config.map((r) => r.address));
  for (const r of config) {
    const node = nodes.get(r.address);
    if (!node) continue;
    for (const [attr, expr] of Object.entries(r.expressions ?? {})) {
      const v = (expr as { constant_value?: unknown } | null)?.constant_value;
      if (sensitive.get(r.address)?.[attr] === true) continue;
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') node.editable[attr] = v;
    }
    for (const ref of [...references(r.expressions), ...(r.depends_on ?? [])]) addEdge(r.address, toAddress(ref));
  }
  // A resource removed from the configuration has no references left to read.
  // Whatever still holds its id in state is still using it.
  for (const gone of prior.filter((r) => !inConfig.has(r.address))) {
    for (const dep of gone.depends_on ?? []) addEdge(gone.address, dep);
    const id = gone.values?.id;
    if (typeof id !== 'string' || id.length < 6) continue;
    for (const other of prior) {
      if (other.address !== gone.address && JSON.stringify(other.values).includes(`"${id}"`)) addEdge(other.address, gone.address);
    }
  }

  const edgeList = [...edges.values()];
  assignVpc(nodes, edgeList);
  return { nodes: [...nodes.values()], edges: edgeList };
}

/** Every resource that depends on `address`, directly or through other resources. */
export function dependents(graph: Graph, address: string): string[] {
  const seen = new Set<string>();
  const queue = [address];
  while (queue.length) {
    const cur = queue.pop()!;
    for (const e of graph.edges) {
      if (e.to === cur && !seen.has(e.from) && e.from !== address) {
        seen.add(e.from);
        queue.push(e.from);
      }
    }
  }
  return [...seen].sort();
}

function managed(list: PlanResource[] | undefined): PlanResource[] {
  return (list ?? []).filter((r) => r.mode === 'managed');
}

function publicValues(r: PlanResource): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r.values ?? {})) {
    if (r.sensitive_values?.[k] === true) continue;
    out[k] = v;
  }
  return out;
}

function references(expr: unknown): string[] {
  if (Array.isArray(expr)) return expr.flatMap(references);
  if (expr && typeof expr === 'object') {
    const o = expr as Record<string, unknown>;
    const own = Array.isArray(o.references) ? (o.references as string[]) : [];
    const nested = Object.entries(o)
      .filter(([k]) => k !== 'references' && k !== 'constant_value')
      .flatMap(([, v]) => references(v));
    return [...own, ...nested];
  }
  return [];
}

/** "aws_vpc.main.id" -> "aws_vpc.main" */
function toAddress(ref: string): string {
  return ref.split('.').slice(0, 2).join('.');
}

function assignVpc(nodes: Map<string, ResourceNode>, edges: Edge[]): void {
  const vpcs = [...nodes.values()].filter((n) => n.type === 'aws_vpc');
  if (vpcs.length === 0) return;
  // Pass 1: resources that reference the VPC directly.
  for (const e of edges) {
    const to = nodes.get(e.to)!;
    if (to.type === 'aws_vpc') nodes.get(e.from)!.parent = to.address;
  }
  // Pass 2: resources placed in the VPC through a subnet or security group.
  const carriers = new Set(['aws_subnet', 'aws_security_group', 'aws_db_subnet_group']);
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of edges) {
      const from = nodes.get(e.from)!;
      const to = nodes.get(e.to)!;
      if (!from.parent && from.type !== 'aws_vpc' && to.parent && carriers.has(to.type)) {
        from.parent = to.parent;
        changed = true;
      }
    }
  }
}
