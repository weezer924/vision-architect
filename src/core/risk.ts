import { monthlyCost } from './cost';
import { dependents } from './graph';
import { BENIGN_REPLACE, DISRUPTIVE_UPDATE, RDS_MAINTENANCE_WINDOW, REPLACE_NOTE, STATEFUL, UPDATE_NOTE } from './rules/aws';
import type { Action, Graph, PlanChange, PlanJson, Reason, RiskItem, RiskLevel, RiskReport } from './types';

/**
 * Turn a plan into risk items. Levels come from the plan and the rule table only;
 * no model output is involved here.
 */
export function assessRisk(plan: PlanJson, graph: Graph): Omit<RiskReport, 'summary'> {
  const changes = (plan.resource_changes ?? []).filter((c) => c.mode === 'managed' && actionOf(c) !== undefined);
  const leaving = new Set(changes.filter((c) => ['delete', 'replace'].includes(actionOf(c)!)).map((c) => c.address));
  const taskDefs = new Map<string, Record<string, unknown>>();
  for (const n of graph.nodes) if (n.type === 'aws_ecs_task_definition') taskDefs.set(`family:${n.attrs.family}`, n.attrs);

  const items = changes.map((c) => assessOne(c, graph, leaving, (a) => taskDefs.get(a)));
  const order: Record<RiskLevel, number> = { high: 0, medium: 1, low: 2 };
  items.sort((a, b) => order[a.level] - order[b.level] || a.address.localeCompare(b.address));
  const total = items.reduce((sum, i) => sum + (i.monthlyCostDelta ?? 0), 0);
  const unpriced = items.filter((i) => i.action !== 'update' && i.monthlyCostDelta === undefined).map((i) => i.address);
  return { items, totalMonthlyCostDelta: Math.round(total * 100) / 100, unpriced };
}

function assessOne(
  c: PlanChange,
  graph: Graph,
  leaving: Set<string>,
  lookup: (address: string) => Record<string, unknown> | undefined,
): RiskItem {
  const action = actionOf(c)!;
  const { before, after } = c.change;
  const replaceCausedBy = (c.change.replace_paths ?? []).map((p) => p.join('.'));
  const changedAttrs = action === 'update' || action === 'replace' ? diffKeys(before, after, c.change.after_unknown, action === 'update') : [];
  const affected = dependents(graph, c.address);
  const reasons: Reason[] = [];
  let level: RiskLevel = 'low';
  const raise = (l: RiskLevel) => {
    if (l === 'high' || (l === 'medium' && level === 'low')) level = l;
  };

  if (action === 'replace') {
    reasons.push({ source: 'plan', text: `Destroyed and created again because ${list(replaceCausedBy)} cannot be changed in place.` });
  } else if (action === 'delete') {
    reasons.push({ source: 'plan', text: 'Destroyed.' });
  } else if (action === 'create') {
    reasons.push({ source: 'plan', text: 'Created.' });
  } else {
    reasons.push({ source: 'plan', text: `Updated in place: ${list(changedAttrs)}.` });
  }

  if (action === 'delete' || action === 'replace') {
    const stateful = STATEFUL[c.type];
    if (stateful) {
      raise('high');
      reasons.push({ source: 'rule', ...stateful });
      if ((c.type === 'aws_db_instance' || c.type === 'aws_rds_cluster') && before?.skip_final_snapshot === true) {
        reasons.push({ source: 'plan', text: 'skip_final_snapshot is true: no snapshot is taken before the database is deleted.' });
      }
    } else if (action === 'replace' && BENIGN_REPLACE[c.type]) {
      reasons.push({ source: 'rule', ...BENIGN_REPLACE[c.type] });
    } else {
      raise('medium');
      if (action === 'replace' && REPLACE_NOTE[c.type]) reasons.push({ source: 'rule', ...REPLACE_NOTE[c.type] });
    }
    if (action === 'delete') {
      const orphans = affected.filter((a) => !leaving.has(a));
      if (orphans.length) {
        raise('high');
        reasons.push({ source: 'graph', text: `Still depended on by ${list(orphans)}, which are not being removed.` });
      }
    }
  }

  if (action === 'update') {
    for (const attr of changedAttrs) {
      const disruptive = DISRUPTIVE_UPDATE[c.type]?.[attr];
      if (disruptive) {
        raise('medium');
        reasons.push({ source: 'rule', ...disruptive });
      }
      const note = UPDATE_NOTE[c.type]?.[attr];
      if (note) reasons.push({ source: 'rule', ...note });
    }
    if ((c.type === 'aws_db_instance' || c.type === 'aws_rds_cluster_instance') && level !== 'low' && after?.apply_immediately !== true) {
      reasons.push({ source: 'rule', ...RDS_MAINTENANCE_WINDOW });
    }
  }

  if (affected.length && action !== 'create') {
    reasons.push({ source: 'graph', text: `Depended on by ${list(affected)}.` });
  }

  const costBefore = monthlyCost(c.type, before, lookup);
  const costAfter = monthlyCost(c.type, after, lookup);
  let monthlyCostDelta: number | undefined;
  if (costBefore !== undefined && costAfter !== undefined) {
    monthlyCostDelta = Math.round((costAfter - costBefore) * 100) / 100;
    if (monthlyCostDelta !== 0) {
      reasons.push({ source: 'estimate', text: `About ${money(monthlyCostDelta)} per month (${money(costBefore, false)} → ${money(costAfter, false)}).` });
    }
  }

  return { address: c.address, action, level, reasons, changedAttrs, replaceCausedBy, affected, monthlyCostDelta };
}

function actionOf(c: PlanChange): Action | undefined {
  const a = c.change.actions;
  if (a.includes('delete') && a.includes('create')) return 'replace';
  if (a.includes('delete')) return 'delete';
  if (a.includes('create')) return 'create';
  if (a.includes('update')) return 'update';
  return undefined;
}

/**
 * Attributes that differ. A value "known after apply" counts as changed for an update
 * (Terraform only lists it when it will change) but not for a replacement, where every
 * computed attribute is unknown.
 */
function diffKeys(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  unknown: Record<string, unknown> = {},
  countUnknown: boolean,
): string[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {}), ...Object.keys(unknown)]);
  return [...keys]
    .filter((k) => (unknown[k] === true ? countUnknown : JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k])))
    .sort();
}

function list(xs: string[]): string {
  return xs.length ? xs.map((x) => `\`${x}\``).join(', ') : 'nothing';
}

export function money(n: number, signed = true): string {
  const s = `$${Math.abs(n).toFixed(2)}`;
  if (!signed) return s;
  return n < 0 ? `-${s}` : `+${s}`;
}
