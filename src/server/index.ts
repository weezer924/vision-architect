import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildGraph } from '../core/graph';
import { describe, toPrompt } from '../core/intent';
import { renderMarkdown } from '../core/report';
import { assessRisk } from '../core/risk';
import type { Intent, RiskReport } from '../core/types';
import { editTerraform, summarize } from './agent';
import * as gh from './github';
import { dirLabel, readStatic } from './static';
import { plan } from './terraform';

const dir = resolve(process.env.TF_DIR ?? '.');
/** What the page shows for the directory: its path from where the server was started, never the full local path. */
const label = dirLabel(process.cwd(), dir);
const port = Number(process.env.API_PORT ?? 8787);
/**
 * Read-only mode is a permission, not a UI preference: the server reads .tf files and nothing else.
 * It runs no terraform, git, gh or claude command, calls no model and writes nothing.
 */
const readOnly = ['1', 'true'].includes(process.env.READ_ONLY ?? '');

/** The change in progress: one at a time. */
let session: { base: string; branch: string; intents: Intent[]; report?: RiskReport } | undefined;

const app = new Hono();

app.onError((err, c) => {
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
  if (readOnly) return c.json({ graph: await readStatic(dir), dir, label, readOnly: true });
  return c.json({ graph: buildGraph(await plan(dir)), dir, label, readOnly: false, session: session && { branch: session.branch } });
});

app.post('/api/apply-intent', async (c) => {
  const intents = (await c.req.json()) as Intent[];
  if (!Array.isArray(intents) || intents.length === 0) return c.json({ error: 'No changes to apply.' }, 400);
  const before = await plan(dir);
  if (!session) {
    await gh.assertClean(dir);
    session = { ...(await gh.startBranch(dir)), intents: [] };
  }
  session.intents.push(...intents);
  session.report = undefined;
  const { text, costUsd } = await editTerraform(dir, toPrompt(intents, buildGraph(before)));
  return c.json({ branch: session.branch, agentNote: text, agentCostUsd: costUsd, diff: await gh.diff(dir) });
});

app.post('/api/plan', async (c) => {
  const planJson = await plan(dir);
  const graph = buildGraph(planJson);
  const assessed = assessRisk(planJson, graph);
  const summary = await summarize(assessed.items, assessed.unpriced, dir).catch((e) => {
    console.error('summary skipped:', e.message);
    return '';
  });
  const report: RiskReport = { ...assessed, summary };
  if (session) session.report = report;
  return c.json({ report, graph });
});

app.post('/api/pr', async (c) => {
  if (!session?.report) return c.json({ error: 'Run the plan first: a pull request needs its risk report.' }, 400);
  const { title } = (await c.req.json().catch(() => ({}))) as { title?: string };
  const prTitle = title?.trim() || (session.intents.length === 1 ? describe(session.intents[0]) : `${session.intents.length} infrastructure changes from the canvas`);
  const intentList = session.intents.map((i) => `- ${describe(i)}`).join('\n');
  const body = `## Intended change\n\n${intentList}\n\n${renderMarkdown(session.report)}`;
  const { base, branch } = session;
  const url = await gh.openPullRequest(dir, base, branch, prTitle, body);
  await gh.discard(dir, base, branch).catch(() => undefined); // back to base; the branch lives on the remote
  session = undefined;
  return c.json({ url });
});

app.post('/api/discard', async (c) => {
  if (session) {
    await gh.discard(dir, session.base, session.branch);
    session = undefined;
  }
  return c.json({ ok: true });
});

serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`API on http://127.0.0.1:${port}, Terraform directory: ${dir}${readOnly ? ' (read-only)' : ''}`);
});
