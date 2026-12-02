import { money } from './risk';
import type { RiskReport, Source } from './types';

const BADGE = { high: '🔴 High', medium: '🟡 Medium', low: '🟢 Low' } as const;
const SOURCE: Record<Source, string> = { plan: 'plan', graph: 'dependency graph', rule: 'rule', estimate: 'estimate' };

/** The risk report as a pull request body. */
export function renderMarkdown(report: RiskReport): string {
  const lines: string[] = ['## Change risk report', ''];
  if (report.items.length === 0) return [...lines, 'The plan has no changes.'].join('\n');

  if (report.summary) lines.push('> ' + report.summary.trim().replace(/\n+/g, '\n> '), '>', '> _Summary written by Claude from the table below._', '');

  lines.push('| Risk | Resource | Action | Monthly cost |', '| --- | --- | --- | --- |');
  for (const i of report.items) {
    const cost = i.monthlyCostDelta ? money(i.monthlyCostDelta) : '—';
    lines.push(`| ${BADGE[i.level]} | \`${i.address}\` | ${i.action} | ${cost} |`);
  }
  lines.push('', `Estimated monthly cost change: **${money(report.totalMonthlyCostDelta)}**`);
  if (report.unpriced.length) lines.push('', `Not included, no price data: ${report.unpriced.map((a) => `\`${a}\``).join(', ')}`);
  lines.push('');

  for (const i of report.items) {
    lines.push(`### ${BADGE[i.level]} · \`${i.address}\` · ${i.action}`, '');
    for (const r of i.reasons) {
      const doc = r.doc ? ` ([AWS docs](${r.doc}))` : '';
      lines.push(`- **${SOURCE[r.source]}** — ${r.text}${doc}`);
    }
    lines.push('');
  }

  lines.push(
    '---',
    'How to read the sources: **plan** and **dependency graph** are facts from `terraform plan`. ' +
      '**rule** is what AWS documentation says about this kind of change; it has not been tested against this infrastructure. ' +
      '**estimate** uses approximate list prices. Risk levels come from rules, not from a model.',
  );
  return lines.join('\n');
}
