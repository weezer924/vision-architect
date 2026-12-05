import { buildGraph } from '../core/graph';
import { describe, toPrompt } from '../core/intent';
import { renderMarkdown } from '../core/report';
import { assessRisk } from '../core/risk';
import type { Graph, Intent, PlanJson, RiskItem, RiskReport } from '../core/types';
import * as git from './github';

/** What the Change session needs from the outside. Git is not here: it runs for real, in `dir`. */
export type ChangePorts = {
  /** `terraform plan` as JSON. Never applies anything. */
  terraform: { plan(dir: string): Promise<PlanJson> };
  agent: {
    /** Let the model edit the Terraform in `dir` and say what it did. */
    edit(dir: string, prompt: string): Promise<{ text: string; costUsd: number }>;
    /** Reword risk items in plain language. It must not add facts. */
    summarize(items: RiskItem[], unpriced: string[], dir: string): Promise<string>;
  };
  /** Open a pull request for a branch that is already pushed. Returns its URL. */
  prHost: { open(dir: string, pr: git.PullRequest): Promise<string> };
};

/** A request the Change session will not carry out, with the HTTP status it deserves. */
export class Refused extends Error {
  status: 400 | 403 | 409;
  constructor(message: string, status: 400 | 403 | 409) {
    super(message);
    this.status = status;
  }

  /** For a route that needs the Change session on a server that has none. */
  static readOnly(): never {
    throw new Refused('This server is in read-only mode.', 403);
  }
}

type Session = { base: string; branch: string; intents: Intent[]; report?: RiskReport };

/**
 * The change in progress, from the first Intent until it is a pull request or thrown away.
 * One at a time, and one call at a time: a call made while another is running is refused.
 */
export function createChangeSession(dir: string, ports: ChangePorts) {
  let session: Session | undefined;
  let running = false;

  const exclusive = async <T>(work: () => Promise<T>): Promise<T> => {
    if (running) throw new Refused('A change is already in progress. Wait for it to finish.', 409);
    running = true;
    try {
      return await work();
    } finally {
      running = false;
    }
  };

  return {
    /** The branch being worked on, if a change is in progress. */
    current: () => session && { branch: session.branch },

    /** Turn Intents into Terraform edits on the change's branch, starting the branch on the first call. */
    begin: (intents: Intent[]) =>
      exclusive(async () => {
        const before = await ports.terraform.plan(dir);
        if (!session) {
          await git.assertClean(dir);
          session = { ...(await git.startBranch(dir)), intents: [] };
        }
        const { text, costUsd } = await ports.agent.edit(dir, toPrompt(intents, buildGraph(before)));
        // Recorded only once the edit worked, so a failed attempt can be sent again without listing it twice.
        session.intents.push(...intents);
        session.report = undefined;
        return { branch: session.branch, agentNote: text, agentCostUsd: costUsd, diff: await git.diff(dir) };
      }),

    /** Plan the edited Terraform and assess it. The report is kept for the pull request. */
    review: () =>
      exclusive(async (): Promise<{ report: RiskReport; graph: Graph }> => {
        const plan = await ports.terraform.plan(dir);
        const graph = buildGraph(plan);
        const assessed = assessRisk(plan, graph);
        const summary = await ports.agent.summarize(assessed.items, assessed.unpriced, dir).catch((e) => {
          console.error('summary skipped:', e.message);
          return '';
        });
        const report: RiskReport = { ...assessed, summary };
        if (session) session.report = report;
        return { report, graph };
      }),

    /**
     * Commit, push and open a pull request whose body is the intended change and the risk report.
     * If it fails part-way the change stays open and this can be called again.
     */
    openPr: (title?: string) =>
      exclusive(async () => {
        if (!session?.report) throw new Refused('Run the plan first: a pull request needs its risk report.', 400);
        const { base, branch, intents, report } = session;
        const prTitle = title?.trim() || (intents.length === 1 ? describe(intents[0]) : `${intents.length} infrastructure changes from the canvas`);
        const body = `## Intended change\n\n${intents.map((i) => `- ${describe(i)}`).join('\n')}\n\n${renderMarkdown(report)}`;
        await git.publishBranch(dir, branch, prTitle);
        const url = await ports.prHost.open(dir, { base, branch, title: prTitle, body });
        await git.discard(dir, base, branch).catch(() => undefined); // back to base; the branch lives on the remote
        session = undefined;
        return url;
      }),

    /** Throw the change away: its branch and every edit on it. */
    discard: () =>
      exclusive(async () => {
        if (!session) return;
        await git.discard(dir, session.base, session.branch);
        session = undefined;
      }),
  };
}

export type ChangeSession = ReturnType<typeof createChangeSession>;
