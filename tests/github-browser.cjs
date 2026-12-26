'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { handleRequest } = require('../server/router');
const { launchChromium } = require('../TME/tests/chromium.cjs');

function hasGit() {
  try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true; }
  catch (error) { return false; }
}

test('GitHub dialog pushes a project, stores no key and returns via Back', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  if (!hasGit()) return t.skip('git is not installed');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-github-browser-'));
  const project = path.join(base, 'game');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'game.tsl'), 'fps(60)\n');
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ exclude: [] }));
  const bare = path.join(base, 'remote.git');
  execFileSync('git', ['init', '--bare', '-q', bare]);
  const repoUrl = 'file://' + bare;
  const previousHome = process.env.TMG_HOME;
  process.env.TMG_HOME = path.join(base, 'state');
  const server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser, page;
  try {
    const open = await fetch(origin + '/api/project/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: project }) });
    assert.ok(open.ok);
    browser = await launchChromium(process.env.TMG_CHROMIUM);
    page = await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('tmg-current-project',${JSON.stringify(project)});` });
    await page.send('Page.navigate', { url: origin + '/' });
    await page.waitFor(`window.currentProjectPath===${JSON.stringify(project)} && !document.getElementById('creating-overlay')`);
    assert.equal(await page.evaluate(`!!document.querySelector('#dropdown-file [data-action="github-push"]')`), true, 'File menu exposes Push to GitHub');
    await page.evaluate(`handleMenuAction('github-push')`);
    await page.waitFor(`document.getElementById('github-overlay') && document.getElementById('github-url')`);
    const ui = await page.evaluate(`(()=>{const o=document.getElementById('github-overlay');return {title:o.querySelector('.modal-title').textContent,urlType:document.getElementById('github-url').type,keyType:document.getElementById('github-key').type,hasCommit:!!document.getElementById('github-commit'),push:document.getElementById('github-push').textContent.trim(),back:document.getElementById('github-back').textContent.trim()};})()`);
    assert.match(ui.title, /GitHub/);
    assert.equal(ui.urlType, 'text');
    assert.equal(ui.keyType, 'password');
    assert.equal(ui.hasCommit, true);
    assert.equal(ui.push, 'Push');
    assert.match(ui.back, /Back/i, 'dialog has a Back button');
    await page.evaluate(`document.getElementById('github-back').click()`);
    await page.waitFor(`!document.getElementById('github-overlay')`);

    await page.evaluate(`handleMenuAction('github-push')`);
    await page.waitFor(`document.getElementById('github-overlay')`);
    await page.evaluate(`document.getElementById('github-url').value=${JSON.stringify(repoUrl)};document.getElementById('github-key').value='temporary-browser-key';document.getElementById('github-commit').value='Browser push from TMG';document.getElementById('github-push').click()`);
    await page.waitFor(`document.querySelector('.github-status.success')`);
    const status = await page.evaluate(`document.querySelector('.github-status').textContent`);
    assert.match(status, /Pushed to/);
    assert.match(status, /branch main/);
    assert.equal(await page.evaluate(`document.getElementById('github-key').value`), '', 'key field is cleared after a successful push');
    assert.equal(execFileSync('git', ['--git-dir', bare, 'log', '--format=%s', 'main'], { encoding: 'utf8' }).trim(), 'Browser push from TMG');
    const tree = execFileSync('git', ['--git-dir', bare, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' });
    assert.ok(tree.includes('game.tsl'));
    const stored = await page.evaluate(`window.TmgJsonState.getItem('tmg-github-settings')`);
    assert.ok(stored && !stored.includes('temporary-browser-key'), 'key is not stored in app state');
    const saved = JSON.parse(stored)[project];
    assert.equal(saved.url, repoUrl);
    assert.equal(saved.message, 'Browser push from TMG');
    assert.ok(!fs.readFileSync(path.join(project, '.git/config'), 'utf8').includes('temporary-browser-key'));

    await page.evaluate(`document.getElementById('github-back').click()`);
    await page.waitFor(`!document.getElementById('github-overlay')`);
    await page.evaluate(`handleMenuAction('github-push')`);
    await page.waitFor(`document.getElementById('github-overlay')`);
    assert.equal(await page.evaluate(`document.getElementById('github-url').value`), repoUrl);
    assert.equal(await page.evaluate(`document.getElementById('github-commit').value`), 'Browser push from TMG');
    assert.equal(await page.evaluate(`document.getElementById('github-key').value`), '');
    await page.evaluate(`document.getElementById('github-back').click()`);
    await page.waitFor(`!document.getElementById('github-overlay')`);
    assert.deepEqual(page.errors, []);
  } finally {
    try { await page?.close(); await browser?.close(); } finally { await new Promise(resolve => server.close(resolve)); }
    fs.rmSync(base, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
  }
});
