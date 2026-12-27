'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { handleRequest } = require('../server/router');

function hasGit() {
  try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true; }
  catch (error) { return false; }
}

test('GitHub push commits the project, pushes to the repo and never stores the key', async t => {
  if (!hasGit()) return t.skip('git is not installed');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-github-push-'));
  const project = path.join(base, 'game');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'game.tsl'), 'fps(60)\n');
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ exclude: [] }));
  const bare = path.join(base, 'remote.git');
  execFileSync('git', ['init', '--bare', '-q', bare]);
  const previousHome = process.env.TMG_HOME;
  process.env.TMG_HOME = path.join(base, 'state');
  const server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const post = (pathname, body) => fetch(origin + pathname, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    let response = await post('/api/github/push', { url: 'file://' + bare, message: 'No project' });
    assert.equal(response.status, 403, 'requires an open project');

    const open = await post('/api/project/open', { path: project });
    assert.ok(open.ok);
    response = await post('/api/github/revert', { project });
    assert.equal(response.status, 400, 'revert requires an existing git repository');
    assert.match((await response.json()).error, /not a git repository/i);

    response = await post('/api/github/push', { project, url: 'https://github.com/example/repo', key: '', message: 'Init' });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /Access key/i);
    response = await post('/api/github/push', { project, url: 'file://' + bare, message: '' });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /Commit message/i);
    response = await post('/api/github/push', { project, url: 'not-a-url', message: 'Init' });
    assert.equal(response.status, 400);
    response = await post('/api/github/push', { project, url: 'https://user:pass@github.com/example/repo', key: 'x', message: 'Init' });
    assert.equal(response.status, 400, 'credentials in URL are rejected');

    const repoUrl = 'file://' + bare;
    response = await post('/api/github/push', { project, url: repoUrl, key: 'local-test-key', message: 'Initial commit from TMG' });
    assert.equal(response.status, 200);
    const first = await response.json();
    assert.equal(first.success, true);
    assert.equal(first.branch, 'main');
    assert.equal(first.committed, true);
    assert.match(first.commit, /^[0-9a-f]{7}$/);
    assert.equal(first.url, repoUrl);
    assert.ok(!JSON.stringify(first).includes('local-test-key'));

    response = await post('/api/github/revert', { project });
    assert.equal(response.status, 400, 'cannot revert the very first commit');
    assert.match((await response.json()).error, /No previous commit/i);

    const tree = execFileSync('git', ['--git-dir', bare, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' });
    assert.ok(tree.includes('game.tsl'));
    const config = fs.readFileSync(path.join(project, '.git/config'), 'utf8');
    assert.ok(config.includes(repoUrl));
    assert.ok(!config.includes('local-test-key'), 'token never enters the repo config');
    assert.ok(!fs.readFileSync(path.join(project, 'game.tsl'), 'utf8').includes('local-test-key'));

    response = await fetch(origin + '/api/github/info?project=' + encodeURIComponent(project));
    assert.equal(response.status, 200);
    const info = await response.json();
    assert.equal(info.hasGit, true);
    assert.equal(info.gitAvailable, true);
    assert.equal(info.url, repoUrl);
    assert.equal(info.branch, 'main');

    fs.writeFileSync(path.join(project, 'game.tsl'), 'fps(30)\n');
    response = await post('/api/github/push', { project, url: repoUrl, key: 'local-test-key', message: 'Second commit' });
    assert.equal(response.status, 200);
    const second = await response.json();
    assert.equal(second.success, true);
    assert.equal(second.committed, true);
    assert.notEqual(second.commit, first.commit);
    const log = execFileSync('git', ['--git-dir', bare, 'log', '--format=%s', 'main'], { encoding: 'utf8' }).trim().split('\n');
    assert.deepEqual(log, ['Second commit', 'Initial commit from TMG']);

    response = await post('/api/github/push', { project, url: repoUrl, key: 'local-test-key', message: 'No new changes' });
    assert.equal(response.status, 200);
    const third = await response.json();
    assert.equal(third.success, true);
    assert.equal(third.committed, false);
    assert.equal(third.commit, second.commit);

    // Revert the latest commit: dirty trees are rejected, a clean tree gets a
    // safe inverse commit restoring the previous files (remote stays unchanged
    // until the next Push).
    fs.writeFileSync(path.join(project, 'game.tsl'), 'fps(15)\n');
    response = await post('/api/github/revert', { project });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /uncommitted changes/i);
    fs.writeFileSync(path.join(project, 'game.tsl'), 'fps(30)\n');
    response = await post('/api/github/revert', { project });
    assert.equal(response.status, 200);
    const reverted = await response.json();
    assert.equal(reverted.success, true);
    assert.equal(reverted.reverted, second.commit);
    assert.match(reverted.commit, /^[0-9a-f]{7}$/);
    assert.match(reverted.message, /Revert "Second commit"/);
    assert.equal(fs.readFileSync(path.join(project, 'game.tsl'), 'utf8'), 'fps(60)\n');
    const localLog = execFileSync('git', ['-C', project, 'log', '--format=%s'], { encoding: 'utf8' }).trim().split('\n');
    assert.equal(localLog[0], 'Revert "Second commit"');
    assert.deepEqual(localLog, ['Revert "Second commit"', 'Second commit', 'Initial commit from TMG']);
    const remoteLogHead = execFileSync('git', ['--git-dir', bare, 'log', '-1', '--format=%s', 'main'], { encoding: 'utf8' }).trim();
    assert.equal(remoteLogHead, 'Second commit', 'revert is local until pushed');

    // A failing push must never echo the access key back in its error.
    const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const fakeBin = path.join(base, 'bin');
    fs.mkdirSync(fakeBin);
    const fakeGit = path.join(fakeBin, 'git');
    fs.writeFileSync(fakeGit, `#!/bin/sh
if [ "$1" = "ls-remote" ]; then
  printf 'ref: refs/heads/main\\tHEAD\\n1111111111111111111111111111111111111111\\tHEAD\\n'
  exit 0
fi
if [ "$1" = "push" ]; then
  echo "fatal: Authentication failed for 'https://x-access-token:SUPERSECRETKEY123@github.com/example/private-repo.git/'" >&2
  exit 128
fi
exec ${JSON.stringify(realGit)} "$@"
`, { mode: 0o755 });
    const previousPath = process.env.PATH;
    process.env.PATH = fakeBin + path.delimiter + (previousPath || '');
    try {
      response = await post('/api/github/push', { project, url: 'https://github.com/example/private-repo', key: 'SUPERSECRETKEY123', message: 'Push with bad auth' });
      assert.equal(response.status, 400);
      const text = await response.text();
      assert.ok(!text.includes('SUPERSECRETKEY123'), 'secret key must not appear in error responses');
      assert.match(text, /Authentication failed/i);
      assert.ok(!fs.readFileSync(path.join(project, '.git/config'), 'utf8').includes('SUPERSECRETKEY123'));
    } finally {
      if (previousPath === undefined) delete process.env.PATH; else process.env.PATH = previousPath;
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(base, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
  }
});
