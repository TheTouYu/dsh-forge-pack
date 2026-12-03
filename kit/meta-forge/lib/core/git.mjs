import { execFileSync } from 'node:child_process';

export function git(root, args, options = {}) {
  const allowFail = options.allowFail !== false;
  try {
    const out = execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: options.timeoutMs || 20000
    });
    return out.replace(/\s+$/, '');
  } catch (err) {
    if (allowFail) return null;
    throw err;
  }
}

export function isGitRepo(root) {
  return git(root, ['rev-parse', '--is-inside-work-tree']) === 'true';
}

export function head(root) {
  return git(root, ['rev-parse', '--short', 'HEAD']);
}

export function branch(root) {
  return git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
}

export function dirty(root) {
  const status = git(root, ['status', '--porcelain']);
  if (status == null) return null;
  return status.length > 0;
}

export function statusPorcelain(root) {
  return git(root, ['status', '--porcelain']) || '';
}

export function lastCommits(root, count = 5) {
  const out = git(root, ['log', '-' + count, '--pretty=format:%h%x09%ad%x09%s', '--date=short']);
  if (!out) return [];
  return out.split('\n').map((line) => {
    const parts = line.split('\t');
    return { hash: parts[0] || '', date: parts[1] || '', subject: parts.slice(2).join('\t') };
  });
}

export function commitsSince(root, from) {
  if (!from) return [];
  const out = git(root, ['log', from + '..HEAD', '--pretty=format:%h%x09%ad%x09%s', '--date=short']);
  if (!out) return [];
  return out.split('\n').map((line) => {
    const parts = line.split('\t');
    return { hash: parts[0] || '', date: parts[1] || '', subject: parts.slice(2).join('\t') };
  });
}

export function commitCount(root, range) {
  const out = git(root, ['rev-list', '--count', range || 'HEAD']);
  const value = Number.parseInt(out || '0', 10);
  return Number.isNaN(value) ? 0 : value;
}

export function shortRef(root, ref) {
  return git(root, ['rev-parse', '--short', ref || 'HEAD']);
}

export function lastCommitTime(root) {
  const out = git(root, ['log', '-1', '--pretty=format:%cI']);
  return out || null;
}

export function remoteUrl(root) {
  return git(root, ['remote', 'get-url', 'origin']);
}
