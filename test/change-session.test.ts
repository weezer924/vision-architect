import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Intent, PlanJson } from '../src/core/types';
import { createChangeSession, Refused, type ChangePorts } from '../src/server/change-session';

const plan: PlanJson = JSON.parse(readFileSync('test/fixtures/plan-update-instance-class.json', 'utf8'));
const intent: Intent = { op: 'set_attribute', address: 'aws_db_instance.main', attr: 'instance_class', from: 'db.t3.micro', to: 'db.t3.large' };

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

describe('Change session', () => {
  let root: string;
  let work: string;
  let origin: string;
  let opened: { base: string; branch: string; title: string; body: string }[];
  let ports: ChangePorts;
  let prFails: boolean;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'change-session-'));
    origin = join(root, 'origin.git');
    work = join(root, 'work');
    git(root, 'init', '--bare', '-b', 'main', origin);
    git(root, 'init', '-b', 'main', work);
    for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) git(work, 'config', k, v);
    git(work, 'remote', 'add', 'origin', origin);
    writeFileSync(join(work, 'main.tf'), 'resource "aws_db_instance" "main" {}\n');
    git(work, 'add', '.');
    git(work, 'commit', '-m', 'start');
    git(work, 'push', '-u', 'origin', 'main');

    opened = [];
    prFails = false;
    ports = {
      terraform: { plan: async () => plan },
      agent: {
        edit: async (dir) => {
          writeFileSync(join(dir, 'main.tf'), 'resource "aws_db_instance" "main" { instance_class = "db.t3.large" }\n');
          return { text: 'Set the instance class.', costUsd: 0.01 };
        },
        summarize: async () => 'A summary.',
      },
      prHost: {
        open: async (_dir, pr) => {
          if (prFails) throw new Error('gh failed');
          opened.push(pr);
          return 'https://example.com/pull/1';
        },
      },
    };
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('refuses to start on top of uncommitted work', async () => {
    writeFileSync(join(work, 'notes.tf'), '# mine\n');
    await expect(createChangeSession(work, ports).begin([intent])).rejects.toThrow(/uncommitted changes/);
  });

  it('edits on its own branch and shows the diff', async () => {
    const change = createChangeSession(work, ports);
    const r = await change.begin([intent]);
    expect(r.branch).toMatch(/^canvas\//);
    expect(r.agentNote).toBe('Set the instance class.');
    expect(r.diff).toContain('db.t3.large');
    expect(change.current()).toEqual({ branch: r.branch });
    expect(git(work, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(r.branch);
  });

  it('keeps one branch across several batches of Intents', async () => {
    const change = createChangeSession(work, ports);
    const first = await change.begin([intent]);
    const second = await change.begin([{ op: 'remove_resource', address: 'aws_sqs_queue.jobs' }]); // the tree is dirty now: no new check
    expect(second.branch).toBe(first.branch);
  });

  it('does not record Intents whose edit failed, so sending them again lists them once', async () => {
    const change = createChangeSession(work, { ...ports, agent: { ...ports.agent, edit: vi.fn().mockRejectedValueOnce(new Error('claude failed')).mockImplementation(ports.agent.edit) } });
    await expect(change.begin([intent])).rejects.toThrow('claude failed');
    await change.begin([intent]);
    await change.review();
    await change.openPr();
    expect(opened[0].body.match(/Set aws_db_instance\.main/g)).toHaveLength(1);
  });

  it('will not open a pull request before the plan has been assessed', async () => {
    const change = createChangeSession(work, ports);
    await change.begin([intent]);
    await expect(change.openPr()).rejects.toThrow(/needs its risk report/);
  });

  it('forgets the report when more Intents arrive', async () => {
    const change = createChangeSession(work, ports);
    await change.begin([intent]);
    await change.review();
    await change.begin([intent]);
    await expect(change.openPr()).rejects.toMatchObject({ status: 400 });
  });

  it('opens a pull request with the Intents and the risk report, then goes back to the base branch', async () => {
    const change = createChangeSession(work, ports);
    const { branch } = await change.begin([intent]);
    const { report } = await change.review();
    expect(report.summary).toBe('A summary.');

    expect(await change.openPr()).toBe('https://example.com/pull/1');
    expect(opened).toHaveLength(1);
    expect(opened[0].base).toBe('main');
    expect(opened[0].branch).toBe(branch);
    expect(opened[0].title).toBe('Set aws_db_instance.main instance_class: "db.t3.micro" → "db.t3.large"');
    expect(opened[0].body).toContain('## Intended change');
    expect(opened[0].body).toContain('## Change risk report');

    expect(change.current()).toBeUndefined();
    expect(git(work, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    expect(git(origin, 'branch', '--list', branch)).toContain(branch); // the branch lives on the remote
    expect(git(work, 'branch', '--list', branch)).toBe('');
  });

  it('uses the title it is given', async () => {
    const change = createChangeSession(work, ports);
    await change.begin([intent]);
    await change.review();
    await change.openPr('  Bigger database  ');
    expect(opened[0].title).toBe('Bigger database');
  });

  it('can be retried after a failed push without committing twice', async () => {
    const change = createChangeSession(work, ports);
    const { branch } = await change.begin([intent]);
    await change.review();

    renameSync(origin, `${origin}.away`);
    await expect(change.openPr()).rejects.toThrow(/push/);
    expect(change.current()).toEqual({ branch }); // still open

    renameSync(`${origin}.away`, origin);
    expect(await change.openPr()).toBe('https://example.com/pull/1');
    expect(git(origin, 'rev-list', '--count', `main..${branch}`)).toBe('1');
  });

  it('can be retried after the pull request host fails', async () => {
    const change = createChangeSession(work, ports);
    await change.begin([intent]);
    await change.review();

    prFails = true;
    await expect(change.openPr()).rejects.toThrow('gh failed');
    expect(change.current()).toBeDefined();

    prFails = false;
    expect(await change.openPr()).toBe('https://example.com/pull/1');
    expect(change.current()).toBeUndefined();
  });

  it('refuses a second call while one is running', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = { ...ports, agent: { ...ports.agent, edit: async (dir: string, prompt: string) => (await gate, ports.agent.edit(dir, prompt)) } };
    const change = createChangeSession(work, slow);

    const first = change.begin([intent]);
    await expect(change.begin([intent])).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/already in progress/) });
    await expect(change.discard()).rejects.toBeInstanceOf(Refused);
    release();
    await expect(first).resolves.toMatchObject({ branch: expect.stringMatching(/^canvas\//) });
    await expect(change.review()).resolves.toBeDefined(); // free again
  });

  it('throws the change away: branch and edits', async () => {
    const change = createChangeSession(work, ports);
    const { branch } = await change.begin([intent]);
    await change.discard();
    expect(change.current()).toBeUndefined();
    expect(git(work, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    expect(git(work, 'branch', '--list', branch)).toBe('');
    expect(readFileSync(join(work, 'main.tf'), 'utf8')).toBe('resource "aws_db_instance" "main" {}\n');
    expect(existsSync(join(work, 'notes.tf'))).toBe(false);
  });

  it('still reviews when the summary cannot be written', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const change = createChangeSession(work, { ...ports, agent: { ...ports.agent, summarize: async () => Promise.reject(new Error('no model')) } });
    await change.begin([intent]);
    expect((await change.review()).report.summary).toBe('');
    quiet.mockRestore();
  });
});
