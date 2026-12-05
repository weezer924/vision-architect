import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildGraph } from '../core/graph';
import type { Intent } from '../core/types';
import { editTerraform, summarize } from './agent';
import { createChangeSession, Refused } from './change-session';
import { createPullRequest } from './github';
import { dirLabel, readStatic } from './static';
import { plan } from './terraform';

const dir = resolve(process.env.TF_DIR ?? '.');
/** What the page shows for the directory: its path from where the server was started, never the full local path. */
const label = dirLabel(process.cwd(), dir);
const port = Number(process.env.API_PORT ?? 8787);
/**
 * Read-only mode is a permission, not a UI preference: the server reads .tf files and nothing else.
 * It runs no terraform, git, gh or claude command, calls no model and writes nothing.
 * In this mode the Change session is never built, so nothing that could run those commands is wired.
 */
const readOnly = ['1', 'true'].includes(process.env.READ_ONLY ?? '');

const changes = readOnly
  ? undefined
  : createChangeSession(dir, {
      terraform: { plan },
      agent: { edit: editTerraform, summarize },
      prHost: { open: createPullRequest },
    });
const session = () => changes ?? Refused.readOnly();

const app = new Hono();

app.onError((err, c) => {
  if (err instanceof Refused) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: err.message }, 500);
});

app.use('/api/*', async (c, next) => {
  if (readOnly && c.req.method !== 'GET') return c.json({ error: 'This server is in read-only mode.' }, 403);
  await next();
});

// Icons are served from the `aws-icons` package rather than copied into this repository.
app.get('/api/icon/:folder/:name', async (c) => {
  const { folder, name } = c.req.param();
  if (!/^(architecture-service|resource)$/.test(folder) || !/^[A-Za-z0-9]+$/.test(name)) return c.notFound();
  const svg = await readFile(`node_modules/aws-icons/icons/${folder}/${name}.svg`).catch(() => undefined);
  return svg ? c.body(svg, 200, { 'content-type': 'image/svg+xml', 'cache-control': 'max-age=86400' }) : c.notFound();
});

app.get('/api/graph', async (c) => {
  if (!changes) return c.json({ graph: await readStatic(dir), dir, label, readOnly: true });
  return c.json({ graph: buildGraph(await plan(dir)), dir, label, readOnly: false, session: changes.current() });
});

app.post('/api/apply-intent', async (c) => {
  const intents = (await c.req.json()) as Intent[];
  if (!Array.isArray(intents) || intents.length === 0) return c.json({ error: 'No changes to apply.' }, 400);
  return c.json(await session().begin(intents));
});

app.post('/api/plan', async (c) => c.json(await session().review()));

app.post('/api/pr', async (c) => {
  const { title } = (await c.req.json().catch(() => ({}))) as { title?: string };
  return c.json({ url: await session().openPr(title) });
});

app.post('/api/discard', async (c) => {
  await session().discard();
  return c.json({ ok: true });
});

serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`API on http://127.0.0.1:${port}, Terraform directory: ${dir}${readOnly ? ' (read-only)' : ''}`);
});
