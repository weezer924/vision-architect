import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exec, run } from './exec';

const git = (dir: string, ...args: string[]) => run('git', args, dir);

export async function currentBranch(dir: string): Promise<string> {
  return (await git(dir, 'rev-parse', '--abbrev-ref', 'HEAD')).trim();
}

/** Uncommitted changes under `dir`, including new files. */
export async function diff(dir: string): Promise<string> {
  await git(dir, 'add', '--intent-to-add', '--', '.');
  return git(dir, 'diff', '--', '.');
}

/** Refuse to start on top of someone's uncommitted work: discard would throw it away. */
export async function assertClean(dir: string): Promise<void> {
  const status = await git(dir, 'status', '--porcelain', '--', '.');
  if (status.trim()) throw new Error(`There are uncommitted changes under the Terraform directory. Commit or stash them first:\n${status}`);
}

export async function startBranch(dir: string): Promise<{ base: string; branch: string }> {
  const base = await currentBranch(dir);
  const branch = `canvas/${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}`;
  await git(dir, 'checkout', '-b', branch);
  return { base, branch };
}

/** Throw away the working branch and everything on it. */
export async function discard(dir: string, base: string, branch: string): Promise<void> {
  await git(dir, 'reset', '--quiet', '--', '.');
  await git(dir, 'checkout', '--', '.');
  await git(dir, 'clean', '-fd', '--', '.');
  await git(dir, 'checkout', base);
  await exec('git', ['branch', '-D', branch], dir);
}

/** Commit, push and open a pull request whose body is the risk report. Returns the PR URL. */
export async function openPullRequest(dir: string, base: string, branch: string, title: string, body: string): Promise<string> {
  await git(dir, 'add', '--', '.');
  await git(dir, 'commit', '-m', title);
  const remotes = (await git(dir, 'remote')).trim();
  if (!remotes) throw new Error(`Committed to ${branch}, but this repository has no git remote, so no pull request was opened.`);
  await git(dir, 'push', '-u', 'origin', branch);
  const tmp = await mkdtemp(join(tmpdir(), 'pr-'));
  try {
    const file = join(tmp, 'body.md');
    await writeFile(file, body);
    return (await run('gh', ['pr', 'create', '--base', base, '--head', branch, '--title', title, '--body-file', file], dir)).trim();
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
