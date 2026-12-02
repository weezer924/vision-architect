import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGraph, dependents } from '../src/core/graph';
import { renderMarkdown } from '../src/core/report';
import { assessRisk } from '../src/core/risk';
import type { PlanJson } from '../src/core/types';
import { focusOn, overview, withoutWorkspaces } from '../src/core/view';
import { readStatic } from '../src/server/static';

const load = (name: string): PlanJson => JSON.parse(readFileSync(`test/fixtures/${name}.json`, 'utf8'));
const assess = (name: string) => {
  const plan = load(name);
  const graph = buildGraph(plan);
  return { graph, report: assessRisk(plan, graph) };
};
const item = (r: ReturnType<typeof assess>['report'], address: string) => r.items.find((i) => i.address === address)!;

describe('buildGraph', () => {
  const graph = buildGraph(load('plan-no-changes'));

  it('has one node per Terraform resource', () => {
    expect(graph.nodes).toHaveLength(23);
    expect(graph.nodes.map((n) => n.address)).toContain('aws_ecs_task_definition.api');
  });

  it('takes edges from configuration references', () => {
    expect(graph.edges).toContainEqual({ from: 'aws_ecs_service.api', to: 'aws_ecs_task_definition.api' });
    expect(graph.edges).toContainEqual({ from: 'aws_ecs_task_definition.api', to: 'aws_db_instance.main' });
    expect(graph.edges).toContainEqual({ from: 'aws_ecs_service.api', to: 'aws_lb_listener.http' }); // depends_on
  });

  it('lists literal attributes as editable', () => {
    const db = graph.nodes.find((n) => n.address === 'aws_db_instance.main')!;
    expect(db.editable.instance_class).toBe('db.t3.medium');
    expect(db.editable.storage_encrypted).toBe(false);
  });

  it('never passes on a value Terraform marks sensitive', () => {
    const plan = load('plan-no-changes');
    const db = plan.prior_state!.values!.root_module!.resources!.find((r) => r.address === 'aws_db_instance.main')!;
    db.values = { ...db.values, password: 'hunter2' };
    db.sensitive_values = { ...db.sensitive_values, password: true };
    const cfg = plan.configuration!.root_module!.resources!.find((r) => r.address === 'aws_db_instance.main')!;
    cfg.expressions = { ...cfg.expressions, password: { constant_value: 'hunter2' } };
    expect(JSON.stringify(buildGraph(plan))).not.toContain('hunter2');
  });

  it('places resources in their VPC', () => {
    const parent = (a: string) => graph.nodes.find((n) => n.address === a)!.parent;
    expect(parent('aws_subnet.private_a')).toBe('aws_vpc.main');
    expect(parent('aws_db_instance.main')).toBe('aws_vpc.main');
    expect(parent('aws_ecs_service.api')).toBe('aws_vpc.main');
    expect(parent('aws_s3_bucket.uploads')).toBeUndefined();
  });

  it('finds indirect dependents', () => {
    expect(dependents(graph, 'aws_db_instance.main')).toEqual(['aws_ecs_service.api', 'aws_ecs_task_definition.api']);
  });
});

describe('assessRisk', () => {
  it('reports nothing for a plan with no changes', () => {
    expect(assess('plan-no-changes').report.items).toEqual([]);
  });

  it('rates an RDS instance class change medium, with outage and cost', () => {
    const { report } = assess('plan-update-instance-class');
    const db = item(report, 'aws_db_instance.main');
    expect(db.action).toBe('update');
    expect(db.level).toBe('medium');
    expect(db.changedAttrs).toEqual(['instance_class']);
    expect(db.reasons.some((r) => r.source === 'rule' && /outage/.test(r.text))).toBe(true);
    expect(db.reasons.some((r) => /maintenance window/.test(r.text))).toBe(true);
    expect(db.monthlyCostDelta).toBeCloseTo((0.225 - 0.072) * 730, 1);
    expect(report.totalMonthlyCostDelta).toBe(db.monthlyCostDelta);
  });

  it('rates replacing a database high and names the attribute that forces it', () => {
    const { report } = assess('plan-replace-encrypted');
    const db = item(report, 'aws_db_instance.main');
    expect(db.action).toBe('replace');
    expect(db.level).toBe('high');
    expect(db.replaceCausedBy).toEqual(['storage_encrypted']);
    expect(db.affected).toEqual(['aws_ecs_service.api', 'aws_ecs_task_definition.api']);
    expect(db.reasons.some((r) => /skip_final_snapshot/.test(r.text))).toBe(true);
    expect(report.items[0].address).toBe('aws_db_instance.main'); // high first
    expect(report.unpriced).toEqual([]);
  });

  it('rates a task definition replacement low: it is a new revision', () => {
    const { report } = assess('plan-replace-encrypted');
    const td = item(report, 'aws_ecs_task_definition.api');
    expect(td.action).toBe('replace');
    expect(td.level).toBe('low');
  });

  it('explains a service update caused by a new task definition', () => {
    const { report } = assess('plan-replace-encrypted');
    const svc = item(report, 'aws_ecs_service.api');
    expect(svc.changedAttrs).toEqual(['task_definition']);
    expect(svc.reasons.some((r) => /rolling deployment/.test(r.text))).toBe(true);
  });

  it('rates deleting a resource others still depend on high', () => {
    const { report } = assess('plan-delete-sg');
    const sg = item(report, 'aws_security_group.db');
    expect(sg.action).toBe('delete');
    expect(sg.level).toBe('high');
    expect(sg.reasons.some((r) => r.source === 'graph' && /aws_db_instance.main/.test(r.text))).toBe(true);
  });
});

describe('cost', () => {
  it('lists resources it has no price for instead of counting them as free', () => {
    const plan = load('plan-no-changes');
    plan.resource_changes!.push({ address: 'aws_sqs_queue.jobs', mode: 'managed', type: 'aws_sqs_queue', name: 'jobs', change: { actions: ['create'], before: null, after: { name: 'jobs' } } });
    const report = assessRisk(plan, buildGraph(plan));
    expect(report.unpriced).toEqual(['aws_sqs_queue.jobs']);
    expect(renderMarkdown({ ...report, summary: '' })).toContain('no price data: `aws_sqs_queue.jobs`');
  });
});

describe('renderMarkdown', () => {
  it('labels every statement with its source', () => {
    const { report } = assess('plan-replace-encrypted');
    const md = renderMarkdown({ ...report, summary: 'The database will be rebuilt.' });
    expect(md).toContain('🔴 High');
    expect(md).toContain('**plan** —');
    expect(md).toContain('**rule** —');
    expect(md).toContain('written by Claude');
  });
});

describe('read-only overview from files', async () => {
  const graph = await readStatic('test/fixtures/static');
  const node = (a: string) => graph.nodes.find((n) => n.address === a)!;
  const has = (from: string, to: string) => graph.edges.some((e) => e.from === from && e.to === to);

  it('finds one workspace per directory with a backend', () => {
    expect(graph.nodes.filter((n) => n.kind === 'workspace').map((n) => n.name).sort()).toEqual(['live/app', 'network']);
  });

  it('shows a module call as one node listing what is inside, nested modules included', () => {
    const api = node('live/app::module.api');
    expect(api.kind).toBe('module');
    expect(api.parent).toBe('workspace:live/app');
    expect(api.contents).toEqual(['aws_ecs_service.this', 'aws_ecs_task_definition.this', 'module.alarm_queue.aws_sqs_queue.this']);
  });

  it('links module calls and resources inside a workspace', () => {
    expect(has('live/app::module.api', 'live/app::module.jobs')).toBe(true);
    expect(has('live/app::aws_cloudwatch_log_group.api', 'live/app::module.api')).toBe(true);
    expect(has('network::aws_subnet.private', 'network::aws_vpc.main')).toBe(true);
  });

  it('links workspaces through remote state, also when the reference goes through a local', () => {
    expect(has('live/app::module.api', 'workspace:network')).toBe(true);
  });

  it('collapses to one node per workspace with a count on each link', () => {
    const top = overview(graph);
    expect(top.nodes.map((n) => n.name).sort()).toEqual(['live/app', 'network']);
    expect(top.edges).toEqual([{ from: 'workspace:live/app', to: 'workspace:network', count: 1 }]);
  });

  it('hides a workspace together with everything inside it and every link to it', () => {
    const rest = withoutWorkspaces(graph, new Set(['workspace:network']));
    expect(rest.nodes.some((n) => n.address.startsWith('network::') || n.address === 'workspace:network')).toBe(false);
    expect(rest.edges.some((e) => e.to === 'workspace:network' || e.from.startsWith('network::'))).toBe(false);
    expect(overview(rest).edges).toEqual([]);
    expect(rest.nodes.some((n) => n.address === 'live/app::module.api')).toBe(true);
  });

  it('opens one workspace and keeps its neighbours closed', () => {
    const view = focusOn(graph, 'workspace:live/app');
    const ids = view.nodes.map((n) => n.address);
    expect(ids).toContain('live/app::module.api');
    expect(ids).toContain('workspace:network');
    expect(ids).not.toContain('network::aws_vpc.main');
    expect(view.edges).toContainEqual({ from: 'live/app::module.api', to: 'workspace:network' });

    const other = focusOn(graph, 'workspace:network');
    expect(other.edges).toContainEqual({ from: 'workspace:live/app', to: 'workspace:network', count: 1 });
  });

  it('hides literal values under secret-looking names', () => {
    expect(node('live/app::module.api').attrs.api_token).toBe('(hidden)');
    expect(JSON.stringify(graph)).not.toContain('not-a-real-token');
  });
});

describe('architecture view', async () => {
  const { architecture } = await import('../src/core/architecture');

  it('opens modules, drops supporting resources and merges the rest into one card per service', async () => {
    const view = architecture(await readStatic('test/fixtures/static'));
    const card = (name: string) => view.nodes.find((n) => n.kind === 'service' && n.name === name);
    expect(card('ECS service')?.parent).toBe('boundary:vpc:live/app');
    expect(card('SQS queue')?.parent).toBe('boundary:ws:live/app');
    expect(view.nodes.find((n) => n.address === 'boundary:vpc:live/app')?.parent).toBe('boundary:ws:live/app');
    expect(view.nodes.find((n) => n.address === 'boundary:ws:live/app')?.parent).toBe('boundary:aws');
    expect(card('SQS queue')?.contents?.some((c) => c.startsWith('module.api.module.alarm_queue.'))).toBe(true);
    expect(view.nodes.some((n) => n.type === 'aws_cloudwatch_log_group' || n.type === 'aws_ecs_task_definition')).toBe(false);
    expect(view.hidden).toBeGreaterThan(0);
    // The workspace that only defines the network is still a box, and the link to it is drawn between boxes.
    expect(view.nodes.some((n) => n.address === 'boundary:vpc:network')).toBe(true);
    expect(view.edges).toContainEqual({ from: 'boundary:ws:live/app', to: 'boundary:ws:network', count: 1 });
  });

  it('narrows to one workspace', async () => {
    const view = architecture(await readStatic('test/fixtures/static'), 'workspace:network');
    expect(view.nodes.filter((n) => n.kind === 'service')).toEqual([]);

    const app = architecture(await readStatic('test/fixtures/static'), 'workspace:live/app');
    expect(app.nodes.find((n) => n.name === 'ECS service')?.parent).toBe('boundary:vpc');
    expect(app.nodes.some((n) => n.address.startsWith('boundary:ws:'))).toBe(false);
    expect(view.nodes.some((n) => n.name === 'ECS service')).toBe(false);
  });

  it('names an icon that the icon package really has', async () => {
    const { SERVICES } = await import('../src/core/architecture');
    const { existsSync } = await import('node:fs');
    const missing = SERVICES.filter(([, , , , icon]) => icon && !existsSync(`node_modules/aws-icons/icons/${icon}.svg`));
    expect(missing).toEqual([]);
  });

  it('works on a plan too, linking services that depend on each other', () => {
    const view = architecture(buildGraph(JSON.parse(readFileSync('test/fixtures/plan-no-changes.json', 'utf8'))));
    expect(view.nodes.map((n) => n.name)).toEqual(expect.arrayContaining(['Load balancer', 'ECS service', 'RDS database', 'S3 bucket']));
    expect(view.edges.length).toBeGreaterThan(0);
  });
});
