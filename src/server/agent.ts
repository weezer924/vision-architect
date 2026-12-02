import type { RiskItem } from '../core/types';
import { exec } from './exec';

const EDIT_MODEL = process.env.CLAUDE_EDIT_MODEL ?? 'sonnet';
const SUMMARY_MODEL = process.env.CLAUDE_SUMMARY_MODEL ?? 'haiku';

type ClaudeResult = { result?: string; is_error?: boolean; total_cost_usd?: number };

async function claude(prompt: string, cwd: string, args: string[]): Promise<{ text: string; costUsd: number }> {
  // Leaving out the "user" setting source keeps the person's own Claude Code preferences
  // (reply language, plugins) out of the result, so the tool behaves the same for everyone.
  const isolation = ['--setting-sources', 'project,local', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence'];
  const r = await exec('claude', ['-p', prompt, '--output-format', 'json', ...isolation, ...args], cwd);
  let parsed: ClaudeResult;
  try {
    parsed = JSON.parse(r.stdout);
  } catch {
    throw new Error(`claude failed:\n${(r.stderr || r.stdout).trim().slice(0, 2000)}`);
  }
  if (r.code !== 0 || parsed.is_error) throw new Error(`claude failed: ${parsed.result ?? r.stderr}`);
  return { text: parsed.result ?? '', costUsd: parsed.total_cost_usd ?? 0 };
}

/** Let Claude Code edit the Terraform in `dir`. It can read and edit files there and nothing else. */
export function editTerraform(dir: string, prompt: string) {
  return claude(prompt, dir, ['--model', EDIT_MODEL, '--tools', 'Read,Edit,Write,Glob,Grep', '--permission-mode', 'acceptEdits']);
}

/** Plain-language summary of risk items. The items stay the source of truth; this only rewords them. */
export async function summarize(items: RiskItem[], unpriced: string[], cwd: string): Promise<string> {
  if (items.length === 0) return '';
  const prompt = [
    'Below are the findings of a Terraform plan review, as JSON. Each reason has a source: plan and graph are facts, rule is from AWS documentation, estimate is a rough cost.',
    'Write a summary for the person who has to approve this change: at most 4 short sentences, plain words, no markdown, no headings.',
    'Start with the most serious consequence. Say what is destroyed or rebuilt, whether service is interrupted, and the cost change.',
    'Use only what is in the JSON. Do not add advice, risks or numbers that are not there.',
    unpriced.length ? `The cost figure leaves out ${unpriced.join(', ')}: there is no price data for them. Say the cost is incomplete; never say it is zero.` : '',
    '',
    JSON.stringify(items.map(({ address, action, level, reasons, monthlyCostDelta }) => ({ address, action, level, monthlyCostDelta, reasons: reasons.map((r) => `[${r.source}] ${r.text}`) }))),
  ].join('\n');
  const { text } = await claude(prompt, cwd, ['--model', SUMMARY_MODEL, '--tools', '']);
  return text.trim();
}
