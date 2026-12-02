import type { Edge, Graph, ModuleConfig, ModuleValues, PlanJson, PlanResource, ResourceNode } from './types';

type Scope = { prefix: string; config: ModuleConfig; inputs: Record<string, unknown>; parent?: Scope };
const NOT_RESOURCES = new Set(['local', 'data', 'each', 'count', 'path', 'terraform', 'self']);

/**
 * Build the resource graph from plan JSON. One node per Terraform resource address,
 * so a node on the canvas can be edited and matched to a plan change.
 * Resources inside modules are included; a reference that passes through a module input or
 * output is followed to the resource behind it.
 */
export function buildGraph(plan: PlanJson): Graph {
  const prior = managed(flatten(plan.prior_state?.values?.root_module));
  const planned = managed(flatten(plan.planned_values?.root_module));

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

  /** The resources a reference written in `scope` points at. */
  const resolve = (ref: string, scope: Scope): string[] => {
    const [head, name, attr] = ref.split('.');
    if (head === 'var') return scope.parent ? references(scope.inputs[name]).flatMap((r) => resolve(r, scope.parent!)) : [];
    if (head === 'module') {
      const child = enter(scope, name);
      const output = child?.config.outputs?.[attr];
      return child && output ? references(output.expression).flatMap((r) => resolve(r, child)) : [];
    }
    return NOT_RESOURCES.has(head) ? [] : [`${scope.prefix}${head}.${name}`];
  };
  const enter = (scope: Scope, call: string): Scope | undefined => {
    const c = scope.config.module_calls?.[call];
    return c?.module && { prefix: `${scope.prefix}module.${call}.`, config: c.module, inputs: c.expressions ?? {}, parent: scope };
  };

  const inConfig = new Set<string>();
  const walk = (scope: Scope) => {
    for (const r of scope.config.resources ?? []) {
      if (r.mode !== 'managed') continue;
      const address = scope.prefix + r.address;
      inConfig.add(address);
      const node = nodes.get(address);
      if (!node) continue;
      for (const [attr, expr] of Object.entries(r.expressions ?? {})) {
        if (sensitive.get(address)?.[attr] === true) continue;
        // Inside a module, an attribute set straight from an input is edited where the module is called.
        const refs = references(expr);
        const input = refs.length === 1 && refs[0].startsWith('var.') ? scope.inputs[refs[0].slice(4)] : undefined;
        const v = ((input ?? expr) as { constant_value?: unknown } | null)?.constant_value;
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') node.editable[attr] = v;
      }
      for (const ref of [...references(r.expressions), ...(r.depends_on ?? [])]) for (const to of resolve(ref, scope)) addEdge(address, to);
    }
    for (const call of Object.keys(scope.config.module_calls ?? {})) {
      const child = enter(scope, call);
      if (child) walk(child);
    }
  };
  walk({ prefix: '', config: plan.configuration?.root_module ?? {}, inputs: {} });

  // Plan JSON leaves out references made inside dynamic blocks and through locals. The state records
  // everything a resource depends on, directly or not: whatever the edges so far do not already
  // lead to must be one of those missing references.
  for (const r of prior.filter((p) => inConfig.has(p.address))) {
    const reached = new Set([r.address]);
    const queue = [r.address];
    while (queue.length) {
      const cur = queue.pop()!;
      for (const e of edges.values()) {
        if (e.from === cur && !reached.has(e.to)) {
          reached.add(e.to);
          queue.push(e.to);
        }
      }
    }
    for (const dep of r.depends_on ?? []) if (!reached.has(dep)) addEdge(r.address, dep);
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

function flatten(module: ModuleValues | undefined): PlanResource[] {
  return module ? [...(module.resources ?? []), ...(module.child_modules ?? []).flatMap(flatten)] : [];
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
