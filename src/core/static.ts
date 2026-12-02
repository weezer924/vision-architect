import type { Edge, Graph, ResourceNode } from './types';

/** One directory of .tf files, already converted from HCL to JSON and merged. */
export type ParsedDir = {
  resource?: Record<string, Record<string, unknown[]>>;
  module?: Record<string, { source?: string; [k: string]: unknown }[]>;
  data?: Record<string, Record<string, unknown[]>>;
  locals?: Record<string, unknown>[];
  terraform?: { backend?: Record<string, { workspaces?: { name?: string }[] | { name?: string } }[]> }[];
};

export type Workspace = {
  /** Directory relative to the root that was read, e.g. "live/prod". */
  path: string;
  parsed: ParsedDir;
  /** For each module call: the resources declared inside that module, nested modules included. */
  moduleContents: Record<string, string[]>;
};

const SECRET_KEY = /pass(word)?|secret|token|private_key|api_key|credential/i;

/**
 * Build a read-only overview from Terraform files alone: no plan, no state, no credentials.
 * A workspace is a box; inside are its module calls and its own resources.
 * It shows what is declared. Variables are not evaluated and count / for_each are not expanded.
 */
export function buildStaticGraph(workspaces: Workspace[]): Graph {
  const nodes: ResourceNode[] = [];
  const edges = new Map<string, Edge>();
  const byBackendName = new Map<string, string>();
  for (const w of workspaces) {
    const name = backendWorkspace(w.parsed);
    if (name) byBackendName.set(name, wsId(w.path));
  }

  for (const w of workspaces) {
    const ws = wsId(w.path);
    const id = (address: string) => `${w.path}::${address}`;
    const known = new Set<string>();
    const all: string[] = [];

    for (const [type, byName] of Object.entries(w.parsed.resource ?? {})) {
      for (const [name, bodies] of Object.entries(byName)) {
        known.add(`${type}.${name}`);
        all.push(`${type}.${name}`);
        nodes.push({ address: id(`${type}.${name}`), type, name, kind: 'resource', attrs: redact(bodies[0]), editable: {}, parent: ws });
      }
    }
    for (const [name, calls] of Object.entries(w.parsed.module ?? {})) {
      const { source, ...args } = calls[0] ?? {};
      const contents = w.moduleContents[name] ?? [];
      all.push(...contents.map((c) => `module.${name}.${c}`));
      nodes.push({ address: id(`module.${name}`), type: 'module', name, kind: 'module', source: String(source ?? ''), contents, attrs: redact(args), editable: {}, parent: ws });
    }
    nodes.push({ address: ws, type: 'workspace', name: w.path, kind: 'workspace', contents: all.sort(), attrs: {}, editable: {} });

    const remote = remoteStates(w.parsed, byBackendName);
    const locals = Object.assign({}, ...(w.parsed.locals ?? [])) as Record<string, unknown>;
    const localCache = new Map<string, Set<string>>();
    const targets = (value: unknown, seen: Set<string> = new Set()): Set<string> => {
      const out = new Set<string>();
      const text = JSON.stringify(value) ?? '';
      for (const m of text.matchAll(/\bmodule\.([A-Za-z0-9_-]+)/g)) if (w.parsed.module?.[m[1]]) out.add(id(`module.${m[1]}`));
      for (const m of text.matchAll(/\bdata\.terraform_remote_state\.([A-Za-z0-9_-]+)/g)) if (remote[m[1]]) out.add(remote[m[1]]);
      for (const m of text.matchAll(/\b([a-z][a-z0-9]*_[a-z0-9_]+)\.([A-Za-z0-9_-]+)/g)) if (known.has(`${m[1]}.${m[2]}`)) out.add(id(`${m[1]}.${m[2]}`));
      for (const m of text.matchAll(/\blocal\.([A-Za-z0-9_-]+)/g)) {
        const name = m[1];
        if (seen.has(name) || !(name in locals)) continue;
        if (!localCache.has(name)) localCache.set(name, targets(locals[name], new Set([...seen, name])));
        for (const t of localCache.get(name)!) out.add(t);
      }
      return out;
    };

    const link = (from: string, body: unknown) => {
      for (const to of targets(body)) if (to !== from) edges.set(`${from}->${to}`, { from, to });
    };
    for (const [type, byName] of Object.entries(w.parsed.resource ?? {})) {
      for (const [name, bodies] of Object.entries(byName)) link(id(`${type}.${name}`), bodies);
    }
    for (const [name, calls] of Object.entries(w.parsed.module ?? {})) link(id(`module.${name}`), calls);
  }

  return { nodes, edges: [...edges.values()] };
}

function wsId(path: string): string {
  return `workspace:${path}`;
}

function backendWorkspace(parsed: ParsedDir): string | undefined {
  for (const t of parsed.terraform ?? []) {
    for (const blocks of Object.values(t.backend ?? {})) {
      for (const b of blocks) {
        const w = Array.isArray(b.workspaces) ? b.workspaces[0] : b.workspaces;
        if (w?.name) return w.name;
      }
    }
  }
  return undefined;
}

/** data.terraform_remote_state.<name> -> id of the workspace it reads, when that workspace was found. */
function remoteStates(parsed: ParsedDir, byBackendName: Map<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, bodies] of Object.entries(parsed.data?.terraform_remote_state ?? {})) {
    const config = (bodies[0] as { config?: { workspaces?: { name?: string } | { name?: string }[] } } | undefined)?.config;
    const w = Array.isArray(config?.workspaces) ? config?.workspaces[0] : config?.workspaces;
    const target = w?.name ? byBackendName.get(w.name) : undefined;
    if (target) out[name] = target;
  }
  return out;
}

/** Literal values under secret-looking keys never leave the server. */
function redact(value: unknown, key = ''): never {
  if (Array.isArray(value)) return value.map((v) => redact(v, key)) as never;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v, k)])) as never;
  }
  if (typeof value === 'string' && SECRET_KEY.test(key) && !value.includes('${')) return '(hidden)' as never;
  return value as never;
}
