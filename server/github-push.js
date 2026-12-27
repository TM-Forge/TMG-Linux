// SPDX-License-Identifier: GPL-3.0-or-later
// Owner: Time And Time Studio
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const MAX_GIT_OUTPUT = 16000;

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function sanitizeText(text, secrets = []) {
  let output = String(text || '');
  for (const secret of secrets) {
    if (!secret) continue;
    output = output.split(secret).join('***');
  }
  output = output.replace(/https?:\/\/[^@\s/'"]+@/g, 'https://');
  return output.slice(-4000);
}

function validateMessage(message) {
  const value = typeof message === 'string' ? message.trim() : '';
  if (!value) throw httpError(400, 'Commit message is required.');
  if (value.length > 2000) throw httpError(400, 'Commit message is too long (max 2000 characters).');
  if (value.includes('\0')) throw httpError(400, 'Commit message is invalid.');
  return value;
}

function parseRepoUrl(input) {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) throw httpError(400, 'Repository URL is required.');
  if (raw.length > 2048) throw httpError(400, 'Repository URL is too long.');
  if (/[\s\x00-\x1f]/.test(raw)) throw httpError(400, 'Repository URL must not contain spaces or control characters.');
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (error) {
    throw httpError(400, 'Enter a valid repository URL, for example https://github.com/owner/repo.');
  }
  if (!['https:', 'http:', 'file:'].includes(parsed.protocol)) {
    throw httpError(400, 'Repository URL must use https:// (or file:// for a local repository).');
  }
  if (parsed.search || parsed.hash) {
    throw httpError(400, 'Repository URL must not include a query string or fragment.');
  }
  if (parsed.protocol === 'file:') {
    if (parsed.hostname && parsed.hostname !== 'localhost') {
      throw httpError(400, 'Invalid local repository URL.');
    }
    if (!parsed.pathname || parsed.pathname === '/') {
      throw httpError(400, 'Repository URL must point to a repository.');
    }
    return {
      publicUrl: parsed.href.replace(/\/+$/, ''),
      host: '',
      pathname: parsed.pathname,
      isLocal: true,
    };
  }
  if (parsed.username || parsed.password) {
    throw httpError(400, 'Do not put credentials in the repository URL. Use the Access Key field instead.');
  }
  if (!parsed.hostname) throw httpError(400, 'Repository URL must include a host.');
  let pathname = parsed.pathname.replace(/\/+$/, '');
  if (!pathname || pathname === '/') {
    throw httpError(400, 'Repository URL must include the owner and repository name.');
  }
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length < 2) {
    throw httpError(400, 'Repository URL must include the owner and repository name.');
  }
  if (!pathname.endsWith('.git')) pathname += '.git';
  return {
    publicUrl: `${parsed.protocol}//${parsed.host}${pathname}`,
    host: parsed.host,
    pathname,
    isLocal: false,
  };
}

function validateKey(key, repo) {
  const value = typeof key === 'string' ? key.trim() : '';
  if (repo.isLocal) return value;
  if (!value) throw httpError(400, 'Access key is required for this repository URL.');
  if (/[\s\x00-\x1f]/.test(value)) throw httpError(400, 'Access key must not contain spaces or newlines.');
  if (value.length > 4096) throw httpError(400, 'Access key is too long.');
  return value;
}

function authenticatedUrl(repo, key) {
  if (repo.isLocal) return repo.publicUrl;
  const parsed = new URL(repo.publicUrl);
  return `${parsed.protocol}//x-access-token:${encodeURIComponent(key)}@${parsed.host}${parsed.pathname}`;
}

function runGit(cwd, args, options = {}) {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let child;
    try {
      child = spawn('git', args, {
        cwd,
        env: { ...process.env, ...(options.env || {}), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      reject(error);
      return;
    }
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch (error) {}
      reject(httpError(504, 'Git command timed out.'));
    }, options.timeout || 120000);
    function finish(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(result);
    }
    child.on('error', (error) => {
      if (error && error.code === 'ENOENT') {
        finish(httpError(500, 'Git is not installed on this machine.'));
      } else {
        finish(error);
      }
    });
    child.stdout.on('data', (chunk) => {
      stdout = (stdout + chunk.toString()).slice(-MAX_GIT_OUTPUT);
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-MAX_GIT_OUTPUT);
    });
    child.on('close', (code) => {
      finish(null, { code: code === null ? 1 : code, stdout, stderr });
    });
    if (options.input !== undefined) child.stdin.end(options.input);
    else child.stdin.end();
  });
}

function gitFailure(result, fallback) {
  const detail = String(result.stderr || result.stdout || '').trim().split(/\r?\n/).filter(Boolean).slice(-6).join('\n');
  return httpError(400, detail || fallback);
}

async function gitOk(cwd, args, options = {}, fallback = 'Git command failed.') {
  const result = await runGit(cwd, args, options);
  if (result.code !== 0) throw gitFailure(result, fallback);
  return result;
}

function cleanRemoteUrl(value) {
  let text = String(value || '').trim();
  if (!text) return '';
  text = text.replace(/^(https?:\/\/)[^@/]+@/i, '$1');
  try {
    const parsed = new URL(text);
    if (parsed.username || parsed.password) {
      parsed.username = '';
      parsed.password = '';
      text = parsed.href.replace(/\/+$/, '');
    }
  } catch (error) {}
  return text;
}

async function info(projectRoot) {
  let gitAvailable = true;
  let url = '';
  let branch = '';
  let hasGit = fs.existsSync(path.join(projectRoot, '.git'));
  const env = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  try {
    const version = await runGit(projectRoot, ['--version'], { env, timeout: 10000 });
    gitAvailable = version.code === 0;
  } catch (error) {
    gitAvailable = false;
  }
  if (hasGit && gitAvailable) {
    const remote = await runGit(projectRoot, ['remote', 'get-url', 'origin'], { env, timeout: 10000 });
    if (remote.code === 0) url = cleanRemoteUrl(remote.stdout);
    const branchResult = await runGit(projectRoot, ['rev-parse', '--abbrev-ref', 'HEAD'], { env, timeout: 10000 });
    if (branchResult.code === 0) {
      const value = branchResult.stdout.trim();
      if (value && value !== 'HEAD') branch = value;
    }
  }
  return { gitAvailable, hasGit, url, branch };
}

async function push(projectRoot, options = {}) {
  const message = validateMessage(options.message);
  const repo = parseRepoUrl(options.url);
  const key = validateKey(options.key, repo);
  const auth = authenticatedUrl(repo, key);
  const encodedKey = key ? encodeURIComponent(key) : '';
  const secrets = [auth, key, encodedKey].filter(Boolean);
  const env = {
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
  };
  try {
    if (!fs.existsSync(path.join(projectRoot, '.git'))) {
      await gitOk(projectRoot, ['init', '-q'], { env }, 'Could not initialize a git repository.');
      await gitOk(projectRoot, ['symbolic-ref', 'HEAD', 'refs/heads/main'], { env }, 'Could not set the default branch.');
    }

    let branchResult = await runGit(projectRoot, ['rev-parse', '--abbrev-ref', 'HEAD'], { env });
    let branch = branchResult.code === 0 ? branchResult.stdout.trim() : '';
    if (!branch || branch === 'HEAD') branch = 'main';

    const nameResult = await runGit(projectRoot, ['config', 'user.name'], { env });
    const emailResult = await runGit(projectRoot, ['config', 'user.email'], { env });
    if (!nameResult.stdout.trim()) {
      env.GIT_AUTHOR_NAME = 'TimeAndTimeStudio';
      env.GIT_COMMITTER_NAME = 'TimeAndTimeStudio';
    }
    if (!emailResult.stdout.trim()) {
      env.GIT_AUTHOR_EMAIL = 'nok.craft.studio@gmail.com';
      env.GIT_COMMITTER_EMAIL = 'nok.craft.studio@gmail.com';
    }

    await gitOk(projectRoot, ['add', '-A'], { env }, 'Could not stage project files.');
    const headCheck = await runGit(projectRoot, ['rev-parse', '--verify', '--quiet', 'HEAD'], { env });
    const hasHead = headCheck.code === 0;
    const staged = await runGit(projectRoot, ['diff', '--cached', '--quiet'], { env });
    const hasChanges = staged.code === 1;
    if (!hasChanges && !hasHead) throw httpError(400, 'Nothing to commit in this project.');
    let committed = false;
    if (hasChanges) {
      const input = message.endsWith('\n') ? message : message + '\n';
      await gitOk(projectRoot, ['commit', '-q', '-F', '-'], { env, input }, 'Git commit failed.');
      committed = true;
    }

    const commitResult = await gitOk(projectRoot, ['rev-parse', 'HEAD'], { env }, 'Could not read the new commit.');
    const commitFull = commitResult.stdout.trim();

    let remoteBranch = branch;
    const lsRemote = await runGit(projectRoot, ['ls-remote', '--symref', auth, 'HEAD'], { env, timeout: 60000 });
    if (lsRemote.code !== 0) throw gitFailure(lsRemote, 'Could not reach the repository.');
    const match = lsRemote.stdout.match(/^ref:\s+refs\/heads\/(\S+)\s+HEAD/m);
    if (match) remoteBranch = match[1];

    const pushResult = await runGit(projectRoot, ['push', auth, `HEAD:refs/heads/${remoteBranch}`], { env, timeout: 120000 });
    if (pushResult.code !== 0) throw gitFailure(pushResult, 'Git push failed.');

    // Keep a credential-free origin URL in the project's git config.
    const existingRemote = await runGit(projectRoot, ['remote', 'get-url', 'origin'], { env });
    if (existingRemote.code === 0) {
      await runGit(projectRoot, ['remote', 'set-url', 'origin', repo.publicUrl], { env });
    } else {
      await runGit(projectRoot, ['remote', 'add', 'origin', repo.publicUrl], { env });
    }

    return {
      success: true,
      url: repo.publicUrl,
      branch: remoteBranch,
      commit: commitFull.slice(0, 7),
      committed,
      output: sanitizeText((pushResult.stdout || pushResult.stderr || '').trim(), secrets),
    };
  } catch (error) {
    if (error && typeof error.message === 'string') error.message = sanitizeText(error.message, secrets);
    throw error;
  }
}

async function revert(projectRoot) {
  const env = {
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
  };
  if (!fs.existsSync(path.join(projectRoot, '.git'))) {
    throw httpError(400, 'This project is not a git repository yet. Push to GitHub first.');
  }
  const head = await runGit(projectRoot, ['rev-parse', '--verify', 'HEAD'], { env, timeout: 10000 });
  if (head.code !== 0) throw httpError(400, 'There is no commit to revert.');
  const parent = await runGit(projectRoot, ['rev-parse', '--verify', 'HEAD~1'], { env, timeout: 10000 });
  if (parent.code !== 0) throw httpError(400, 'No previous commit to revert.');
  const status = await runGit(projectRoot, ['status', '--porcelain'], { env, timeout: 10000 });
  if (status.code !== 0) throw gitFailure(status, 'Could not read git status.');
  if (status.stdout.trim()) {
    throw httpError(400, 'Commit or discard uncommitted changes before reverting.');
  }
  const nameResult = await runGit(projectRoot, ['config', 'user.name'], { env, timeout: 10000 });
  const emailResult = await runGit(projectRoot, ['config', 'user.email'], { env, timeout: 10000 });
  if (!nameResult.stdout.trim()) {
    env.GIT_AUTHOR_NAME = 'TimeAndTimeStudio';
    env.GIT_COMMITTER_NAME = 'TimeAndTimeStudio';
  }
  if (!emailResult.stdout.trim()) {
    env.GIT_AUTHOR_EMAIL = 'nok.craft.studio@gmail.com';
    env.GIT_COMMITTER_EMAIL = 'nok.craft.studio@gmail.com';
  }
  const oldHash = head.stdout.trim();
  const result = await runGit(projectRoot, ['revert', '--no-edit', 'HEAD'], { env, timeout: 30000 });
  if (result.code !== 0) {
    await runGit(projectRoot, ['revert', '--abort'], { env, timeout: 10000 });
    throw gitFailure(result, 'Git revert failed.');
  }
  const newHead = await gitOk(projectRoot, ['rev-parse', 'HEAD'], { env, timeout: 10000 }, 'Could not read the revert commit.');
  const subject = await gitOk(projectRoot, ['log', '-1', '--format=%s'], { env, timeout: 10000 }, 'Could not read the revert message.');
  return {
    success: true,
    reverted: oldHash.slice(0, 7),
    commit: newHead.stdout.trim().slice(0, 7),
    message: subject.stdout.trim(),
    output: sanitizeText((result.stdout || result.stderr || '').trim()),
  };
}

module.exports = { push, revert, info, parseRepoUrl, sanitizeText };
