import { execFileSync } from 'node:child_process';

import { LabError } from './errors.mjs';

const GIT_ENV = {
  ...process.env,
  GIT_PAGER: 'cat',
  GIT_TERMINAL_PROMPT: '0',
};

function runGit(root, args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    env: GIT_ENV,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 10000,
  }).trim();
}

export function git(root, args, options = {}) {
  try {
    return runGit(root, args);
  } catch (error) {
    if (options.allowFail) return null;
    throw new LabError(`git ${args.join(' ')} 失败：${error.message}`, 1);
  }
}

export function isGitRepo(root) {
  return git(root, ['rev-parse', '--git-dir'], { allowFail: true }) !== null;
}

export function getGitInfo(root) {
  if (!isGitRepo(root)) {
    return { isRepo: false, head: null, headFull: null, branch: null, dirty: false, dirtyFiles: [], lastCommits: [] };
  }
  const headFull = git(root, ['rev-parse', 'HEAD'], { allowFail: true });
  const head = headFull ? git(root, ['rev-parse', '--short=7', 'HEAD'], { allowFail: true }) : null;
  let branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true });
  if (branch === 'HEAD') branch = null;
  const status = git(root, ['status', '--porcelain'], { allowFail: true }) ?? '';
  const dirtyFiles = status ? status.split('\n').filter(Boolean) : [];
  const lastCommits = headFull ? getCommits(root, { limit: 5 }) : [];
  return { isRepo: true, head, headFull, branch, dirty: dirtyFiles.length > 0, dirtyFiles, lastCommits };
}

export function getCommits(root, options = {}) {
  if (!isGitRepo(root)) return [];
  const limit = options.limit ?? 20;
  const args = ['log', `-n`, String(limit), '--format=%h	%s'];
  if (options.range) args.push(options.range);
  const output = git(root, args, { allowFail: true });
  if (!output) return [];
  return output.split('\n').filter(Boolean).map((line) => {
    const [hash, ...rest] = line.split('\t');
    return { hash, subject: rest.join('\t') };
  });
}

export function countCommits(root, range) {
  if (!isGitRepo(root)) return 0;
  const output = git(root, ['rev-list', '--count', range], { allowFail: true });
  if (output === null) return 0;
  const count = Number.parseInt(output, 10);
  return Number.isNaN(count) ? 0 : count;
}

export function isCommit(root, revision) {
  if (!revision || !isGitRepo(root)) return false;
  return git(root, ['cat-file', '-e', `${revision}^{commit}`], { allowFail: true }) !== null;
}

export function resolveCommit(root, revision) {
  if (!isCommit(root, revision)) return null;
  return git(root, ['rev-parse', revision], { allowFail: true });
}

export function latestTag(root) {
  if (!isGitRepo(root)) return null;
  return git(root, ['describe', '--tags', '--abbrev=0'], { allowFail: true });
}

export function commitsSinceDate(root, date) {
  if (!isGitRepo(root)) return [];
  const output = git(root, ['log', '--since', `${date} 00:00:00`, '--format=%h	%s'], { allowFail: true });
  if (!output) return [];
  return output.split('\n').filter(Boolean).map((line) => {
    const [hash, ...rest] = line.split('\t');
    return { hash, subject: rest.join('\t') };
  });
}
