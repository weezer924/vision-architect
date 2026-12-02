import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PlanJson } from '../core/types';
import { run } from './exec';

/** Extra arguments for `terraform plan`, e.g. "-refresh=false" for the offline example. */
const planArgs = (process.env.TF_PLAN_ARGS ?? '').split(' ').filter(Boolean);

/** Run `terraform plan` in `dir` and return it as JSON. Never applies anything. */
export async function plan(dir: string): Promise<PlanJson> {
  const tmp = await mkdtemp(join(tmpdir(), 'tfplan-'));
  const file = join(tmp, 'plan.bin');
  try {
    await run('terraform', ['plan', '-input=false', '-no-color', '-lock=false', `-out=${file}`, ...planArgs], dir);
    return JSON.parse(await run('terraform', ['show', '-json', file], dir)) as PlanJson;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
