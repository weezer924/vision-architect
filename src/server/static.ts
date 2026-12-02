import { parse } from '@cdktf/hcl2json';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import { buildStaticGraph, type ParsedDir, type Workspace } from '../core/static';
import type { Graph } from '../core/types';

const SKIP = new Set(['.terraform', '.git', 'node_modules']);
const MAX_DEPTH = 6;

/** The directory as shown to the viewer: its path from `from`, or just its name when it is not below `from`. */
export function dirLabel(from: string, dir: string): string {
  const rel = relative(from, dir);
  return rel && !rel.startsWith('..') ? rel : basename(dir);
}

/**
 * Read Terraform files under `root` into a graph. Runs no terraform command and needs no credentials.
 * Every directory with a backend block is one workspace; if there is none, `root` itself is the workspace.
 */
export async function readStatic(root: string): Promise<Graph> {
  const cache = new Map<string, Promise<ParsedDir>>();
  const parseDir = (dir: string) => {
    if (!cache.has(dir)) cache.set(dir, parseTfFiles(dir));
    return cache.get(dir)!;
  };

  const dirs = await findWorkspaces(root, parseDir);
  const workspaces: Workspace[] = [];
  for (const dir of dirs) {
    const parsed = await parseDir(dir);
    const moduleContents: Record<string, string[]> = {};
    for (const [name, calls] of Object.entries(parsed.module ?? {})) {
      moduleContents[name] = await contentsOf(dir, String(calls[0]?.source ?? ''), parseDir, []);
    }
    workspaces.push({ path: relative(root, dir) || '.', parsed, moduleContents });
  }
  return buildStaticGraph(workspaces);
}

async function parseTfFiles(dir: string): Promise<ParsedDir> {
  const merged: Record<string, unknown> = {};
  const names = (await readdir(dir).catch(() => [])).filter((n) => n.endsWith('.tf')).sort();
  for (const name of names) {
    const file = join(dir, name);
    const parsed = (await parse(file, await readFile(file, 'utf8'))) as Record<string, unknown>;
    for (const [key, value] of Object.entries(parsed)) {
      const prev = merged[key];
      if (Array.isArray(value)) merged[key] = [...((prev as unknown[]) ?? []), ...value];
      else merged[key] = mergeBlocks(prev as Record<string, unknown> | undefined, value as Record<string, unknown>);
    }
  }
  return merged as ParsedDir;
}

/** resource / data are two levels deep (type, then name); module is one. Merge without losing siblings. */
function mergeBlocks(a: Record<string, unknown> = {}, b: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    out[k] = Array.isArray(v) || !out[k] ? v : { ...(out[k] as object), ...(v as object) };
  }
  return out;
}

async function findWorkspaces(root: string, parseDir: (d: string) => Promise<ParsedDir>): Promise<string[]> {
  const found: string[] = [];
  const walk = async (dir: string, depth: number) => {
    const parsed = await parseDir(dir);
    if (parsed.terraform?.some((t) => t.backend)) found.push(dir);
    if (depth >= MAX_DEPTH) return;
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (e.isDirectory() && !SKIP.has(e.name) && !e.name.startsWith('.')) await walk(join(dir, e.name), depth + 1);
    }
  };
  await walk(root, 0);
  return found.length ? found.sort() : [root];
}

/** "type.name" of every resource in a local module, nested modules included as "module.x.type.name". */
async function contentsOf(fromDir: string, source: string, parseDir: (d: string) => Promise<ParsedDir>, trail: string[]): Promise<string[]> {
  if (!source.startsWith('.')) return []; // registry or git module: not on disk
  const dir = resolve(fromDir, source);
  if (trail.includes(dir) || trail.length >= MAX_DEPTH) return [];
  const parsed = await parseDir(dir);
  const out: string[] = [];
  for (const [type, byName] of Object.entries(parsed.resource ?? {})) for (const name of Object.keys(byName)) out.push(`${type}.${name}`);
  for (const [name, calls] of Object.entries(parsed.module ?? {})) {
    const inner = await contentsOf(dir, String(calls[0]?.source ?? ''), parseDir, [...trail, dir]);
    out.push(...inner.map((c) => `module.${name}.${c}`));
  }
  return out.sort();
}
