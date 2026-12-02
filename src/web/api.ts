import type { Graph, Intent, RiskReport } from '../core/types';

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({ error: `${path} returned ${res.status}` }));
  if (!res.ok) throw new Error(data.error ?? `${path} returned ${res.status}`);
  return data as T;
}

export const api = {
  graph: () => call<{ graph: Graph; dir: string; label: string; readOnly: boolean }>('/api/graph'),
  applyIntent: (intents: Intent[]) => call<{ branch: string; agentNote: string; diff: string }>('/api/apply-intent', intents),
  plan: () => call<{ report: RiskReport; graph: Graph }>('/api/plan', {}),
  openPr: () => call<{ url: string }>('/api/pr', {}),
  discard: () => call<{ ok: true }>('/api/discard', {}),
};
