'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { handleRequest } = require('../server/router');
const { launchChromium } = require('../TME/tests/chromium.cjs');

test('Pixel Tool Close Project returns to its own start screen and keeps the TMG project open', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-pixel-project-'));
  const project = path.join(base, 'game');
  fs.mkdirSync(project, { recursive: true });
  const code = 'fps(60)\n';
  fs.writeFileSync(path.join(project, 'game.tsl'), code);
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ exclude: [] }));
  const previousHome = process.env.TMG_HOME;
  process.env.TMG_HOME = path.join(base, 'state');
  const server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const open = await fetch(origin + '/api/project/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: project }) });
  assert.ok(open.ok);
  let browser, page;
  const frame = `Array.from(document.querySelectorAll('#docs-view iframe')).find(f=>f.getBoundingClientRect().width>0)?.contentWindow`;
  try {
    browser = await launchChromium(process.env.TMG_CHROMIUM);
    page = await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('tmg-current-project',${JSON.stringify(project)});` });
    await page.send('Page.navigate', { url: origin + '/' });
    await page.waitFor(`window.currentProjectPath===${JSON.stringify(project)} && !document.getElementById('creating-overlay') && typeof window.editor.openFile==='function'`);
    await page.evaluate(`window.editor.openFile('game.tsl', ${JSON.stringify(code)}, {noFocus:true})`);
    await page.evaluate(`showDocs('tool-pixel')`);
    await page.waitFor(`(()=>{const w=${frame};return !!(w && w.TmgOpenDialog && w.document.getElementById('start-screen').style.display==='flex');})()`);

    // Create a project; its draft snapshot is written asynchronously via the Worker.
    await page.evaluate(`(()=>{const w=${frame};w.document.getElementById('start-new').click();})()`);
    await page.waitFor(`(()=>{const w=${frame};return !w.document.getElementById('size-overlay').hidden;})()`);
    await page.evaluate(`(()=>{const w=${frame};w.document.getElementById('input-width').value='16';w.document.getElementById('input-height').value='16';w.document.getElementById('size-create').click();})()`);
    await page.waitFor(`(()=>{const w=${frame};return w.document.getElementById('display-canvas').width===16 && w.document.getElementById('start-screen').style.display==='none';})()`);
    const sessionPath = path.join(project, '.pixel-session.json');
    for (let i = 0; i < 60 && !fs.existsSync(sessionPath); i++) await new Promise(r => setTimeout(r, 100));
    assert.equal(fs.existsSync(sessionPath), true, 'new pixel project writes its session snapshot');
    const draft = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
    assert.equal(draft.proj.width, 16);
    assert.equal(draft.proj.height, 16);
    assert.equal(draft.proj.frames.length, 1);

    // File -> Close Project stays inside the tool and leaves the TMG project untouched.
    const before = await page.evaluate(`({ project: window.currentProjectPath, tabs: document.querySelectorAll('.editor-tab').length })`);
    await page.evaluate(`(()=>{const w=${frame};w.document.querySelector('[data-act="close"]').click();})()`);
    await page.waitFor(`(()=>{const w=${frame};return w.document.getElementById('start-screen').style.display==='flex';})()`);
    const after = await page.evaluate(`(()=>{const w=${frame};return { project: window.currentProjectPath, tabs: document.querySelectorAll('.editor-tab').length, name: w.document.getElementById('project-name').value };})()`);
    assert.equal(after.project, before.project, 'Close Project does not close the surrounding TMG project');
    assert.equal(after.tabs, before.tabs, 'Close Project keeps the studio tabs');
    assert.equal(after.name, '');
    assert.equal(fs.existsSync(sessionPath), true, 'closing the pixel project keeps the unsaved session snapshot');

    // Closing the tool tab and reopening restores the snapshotted canvas.
    await page.evaluate(`closeDocsTab('tool-pixel')`);
    await page.waitFor(`!document.getElementById('docs-tab-tool-pixel')`);
    await page.evaluate(`showDocs('tool-pixel')`);
    await page.waitFor(`(()=>{const w=${frame};const c=w&&w.document&&w.document.getElementById('display-canvas');const s=w&&w.document&&w.document.getElementById('start-screen');return !!(c&&c.width===16&&s&&s.style.display==='none');})()`, 15000);
    assert.equal(await page.evaluate(`document.querySelectorAll('.editor-tab').length`), before.tabs, 'reopening keeps the studio tabs intact');
    assert.deepEqual(page.errors, []);
  } finally {
    try { await page?.close(); await browser?.close(); } finally {
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(base, { recursive: true, force: true });
      if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
    }
  }
});
