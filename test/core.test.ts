import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGraph, dependents } from '../src/core/graph';
import { renderMarkdown } from '../src/core/report';
import { assessRisk } from '../src/core/risk';
import type { PlanJson, ResourceNode } from '../src/core/types';
import { focusOn, overview, withoutWorkspaces } from '../src/core/view';
import { repoOf } from '../src/server/github';
import { dirLabel, readStatic } from '../src/server/static';

const load = (name: string): PlanJson => JSON.parse(readFileSync(`test/fixtures/${name}.json`, 'utf8'));
const assess = (name: string) => {
  const plan = load(name);
  const graph = buildGraph(plan);
  return { graph, report: assessRisk(plan, graph) };
};
const item = (r: ReturnType<typeof assess>['report'], address: string) => r.items.find((i) => i.address === address)!;

describe('buildGraph', () => {
  const graph = buildGraph(load('plan-no-changes'));
  const node = (a: string) => graph.nodes.find((n) => n.address === a)!;

  it('has one node per Terraform resource, including those inside modules', () => {
    expect(graph.nodes).toHaveLength(58);
    expect(graph.nodes.map((n) => n.address)).toContain('module.orders.aws_ecs_task_definition.this');
  });

  it('takes edges from configuration references', () => {
    expect(graph.edges).toContainEqual({ from: 'aws_rds_cluster_instance.orders', to: 'aws_rds_cluster.orders' });
    expect(graph.edges).toContainEqual({ from: 'module.orders.aws_ecs_service.this', to: 'module.orders.aws_ecs_task_definition.this' });
  });

  it('follows a reference through a module input to the resource behind it', () => {
    expect(graph.edges).toContainEqual({ from: 'module.orders.aws_ecs_task_definition.this', to: 'aws_rds_cluster.orders' });
    expect(graph.edges).toContainEqual({ from: 'module.orders.aws_ecs_service.this', to: 'aws_ecs_cluster.main' });
  });

  it('follows a reference through a module output', () => {
    // The ui is given the other services' hostnames, which are outputs of their modules.
    expect(graph.edges).toContainEqual({ from: 'module.ui.aws_ecs_task_definition.this', to: 'module.catalog.aws_service_discovery_service.this' });
  });

  it('recovers a reference made inside a dynamic block from the dependencies in state', () => {
    expect(graph.edges).toContainEqual({ from: 'module.ui.aws_ecs_service.this', to: 'aws_lb_target_group.ui' });
    expect(graph.edges).not.toContainEqual({ from: 'module.ui.aws_ecs_service.this', to: 'aws_vpc.main' }); // already reached through the subnets
  });

  it('lists literal attributes as editable', () => {
    const db = node('aws_rds_cluster.orders');
    expect(db.editable.engine_version).toBe('16.4');
    expect(db.editable.storage_encrypted).toBe(false);
  });

  it('offers an attribute set from a module input for editing, with the value the call passes', () => {
    expect(node('module.orders.aws_ecs_service.this').editable.desired_count).toBe(2);
  });

  it('never passes on a value Terraform marks sensitive', () => {
    const plan = load('plan-no-changes');
    const db = plan.prior_state!.values!.root_module!.resources!.find((r) => r.address === 'aws_rds_cluster.orders')!;
    db.values = { ...db.values, master_password: 'hunter2' };
    db.sensitive_values = { ...db.sensitive_values, master_password: true };
    const cfg = plan.configuration!.root_module!.resources!.find((r) => r.address === 'aws_rds_cluster.orders')!;
    cfg.expressions = { ...cfg.expressions, master_password: { constant_value: 'hunter2' } };
    expect(JSON.stringify(buildGraph(plan))).not.toContain('hunter2');
  });

  it('places resources in their VPC', () => {
    expect(node('aws_subnet.private_a').parent).toBe('aws_vpc.main');
    expect(node('aws_rds_cluster.orders').parent).toBe('aws_vpc.main');
    expect(node('module.ui.aws_ecs_service.this').parent).toBe('aws_vpc.main');
    expect(node('aws_dynamodb_table.carts').parent).toBeUndefined();
  });

  it('finds indirect dependents', () => {
    expect(dependents(graph, 'aws_rds_cluster.orders')).toEqual(['aws_rds_cluster_instance.orders', 'module.orders.aws_ecs_service.this', 'module.orders.aws_ecs_task_definition.this']);
  });
});

describe('assessRisk', () => {
  it('reports nothing for a plan with no changes', () => {
    expect(assess('plan-no-changes').report.items).toEqual([]);
  });

  it('rates a database instance class change medium, with outage and cost', () => {
    const { report } = assess('plan-update-instance-class');
    const db = item(report, 'aws_rds_cluster_instance.orders');
    expect(db.action).toBe('update');
    expect(db.level).toBe('medium');
    expect(db.changedAttrs).toEqual(['instance_class']);
    expect(db.reasons.some((r) => r.source === 'rule' && /outage/.test(r.text))).toBe(true);
    expect(db.reasons.some((r) => /maintenance window/.test(r.text))).toBe(true);
    expect(db.monthlyCostDelta).toBeCloseTo((0.519 - 0.26) * 730, 1);
    expect(report.totalMonthlyCostDelta).toBe(db.monthlyCostDelta);
  });

  it('rates replacing a database high and names the attribute that forces it', () => {
    const { report } = assess('plan-replace-encrypted');
    const db = item(report, 'aws_rds_cluster.orders');
    expect(db.action).toBe('replace');
    expect(db.level).toBe('high');
    expect(db.replaceCausedBy).toEqual(['storage_encrypted']);
    expect(db.affected).toEqual(['aws_rds_cluster_instance.orders', 'module.orders.aws_ecs_service.this', 'module.orders.aws_ecs_task_definition.this']);
    expect(db.reasons.some((r) => /skip_final_snapshot/.test(r.text))).toBe(true);
    expect(report.items[0].address).toBe('aws_rds_cluster.orders'); // high first
    expect(report.unpriced).toEqual(['aws_rds_cluster.orders']);
  });

  it('rates a task definition replacement low: it is a new revision', () => {
    const { report } = assess('plan-replace-encrypted');
    const td = item(report, 'module.orders.aws_ecs_task_definition.this');
    expect(td.action).toBe('replace');
    expect(td.level).toBe('low');
  });

  it('explains a service update caused by a new task definition', () => {
    const { report } = assess('plan-replace-encrypted');
    const svc = item(report, 'module.orders.aws_ecs_service.this');
    expect(svc.changedAttrs).toEqual(['task_definition']);
    expect(svc.reasons.some((r) => /rolling deployment/.test(r.text))).toBe(true);
  });

  it('rates deleting a resource others still depend on high', () => {
    const { report } = assess('plan-delete-sg');
    const sg = item(report, 'aws_security_group.orders_db');
    expect(sg.action).toBe('delete');
    expect(sg.level).toBe('high');
    expect(sg.reasons.some((r) => r.source === 'graph' && /aws_rds_cluster.orders/.test(r.text))).toBe(true);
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
    const card = (kind: string) => view.nodes.find((n) => n.kind === 'service' && n.caption === kind);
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
    expect(app.nodes.find((n) => n.caption === 'ECS service')?.parent).toBe('boundary:vpc');
    expect(app.nodes.some((n) => n.address.startsWith('boundary:ws:'))).toBe(false);
    expect(view.nodes.some((n) => n.caption === 'ECS service')).toBe(false);
  });

  it('names an icon that the icon package really has', async () => {
    const { SERVICES } = await import('../src/core/architecture');
    const { existsSync } = await import('node:fs');
    const missing = SERVICES.filter(([, , , , icon]) => icon && !existsSync(`node_modules/aws-icons/icons/${icon}.svg`));
    expect(missing).toEqual([]);
  });

  describe('on a plan', () => {
    const graph = buildGraph(JSON.parse(readFileSync('test/fixtures/plan-no-changes.json', 'utf8')));
    const view = architecture(graph);
    const card = (kind: string, name: string) => view.nodes.find((n) => n.caption === kind && n.name === name)!;
    const linked = (from: ResourceNode, to: ResourceNode) => view.edges.some((e) => e.from === from.address && e.to === to.address);

    it('draws one icon per resource while a kind is few, named after its module', () => {
      expect(view.nodes.filter((n) => n.caption === 'ECS service').map((n) => n.name).sort()).toEqual(['carts', 'catalog', 'checkout', 'orders', 'ui']);
      expect(card('ECS service', 'orders').of).toEqual(['module.orders.aws_ecs_service.this']);
      expect(card('Aurora cluster', 'orders').parent).toBe('boundary:vpc');
      expect(card('DynamoDB table', 'carts').parent).toBe('boundary:aws');
    });

    it('links a service to the stores it uses, through its task definition', () => {
      expect(linked(card('ECS service', 'orders'), card('Aurora cluster', 'orders'))).toBe(true);
      expect(linked(card('ECS service', 'orders'), card('SQS queue', 'orders'))).toBe(true);
      expect(linked(card('ECS service', 'carts'), card('DynamoDB table', 'carts'))).toBe(true);
      expect(linked(card('ECS service', 'carts'), card('Aurora cluster', 'orders'))).toBe(false);
    });

    it('links services that call each other, and the service behind the load balancer', () => {
      expect(linked(card('ECS service', 'ui'), card('ECS service', 'catalog'))).toBe(true);
      expect(linked(card('ECS service', 'ui'), card('Load balancer', 'main'))).toBe(true);
      expect(linked(card('ECS service', 'orders'), card('Load balancer', 'main'))).toBe(false);
      // catalog does not call anything: being called by the ui must not give it the ui's links.
      expect(view.edges.filter((e) => e.from === card('ECS service', 'catalog').address).map((e) => e.to)).toEqual([card('Aurora cluster', 'catalog').address]);
    });
  });
});

describe('repoOf', () => {
  it('names the repository a remote URL points at', () => {
    expect(repoOf('https://github.com/someone/infra.git\n')).toBe('github.com/someone/infra');
    expect(repoOf('https://github.com/someone/infra')).toBe('github.com/someone/infra');
    expect(repoOf('git@github.com:someone/infra.git')).toBe('github.com/someone/infra');
    expect(repoOf('ssh://git@git.example.com:22/someone/infra.git')).toBe('git.example.com/someone/infra');
    expect(repoOf('/srv/git/infra.git')).toBeUndefined();
  });
});

describe('dirLabel', () => {
  it('shows the path from where the server runs, never the full local path', () => {
    expect(dirLabel('/home/me/tool', '/home/me/tool/examples/store')).toBe('examples/store');
    expect(dirLabel('/home/me/tool', '/home/me/tool')).toBe('tool');
    expect(dirLabel('/home/me/tool', '/home/me/work/infra')).toBe('infra');
  });
});
