'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { handleRequest } = require('../server/router');
const { launchChromium } = require('../TME/tests/chromium.cjs');

test('Start screen covers the editor from first paint while slow state/project loading runs', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-start-screen-'));
  const project = path.join(base, 'project');
  fs.mkdirSync(path.join(project, 'TME', 'tme'), { recursive: true });
  fs.writeFileSync(path.join(project, 'game.tsl'), 'fps(60)\n');
  const previousHome = process.env.TMG_HOME;
  process.env.TMG_HOME = path.join(base, 'state');
  const delays = { state: 700, open: 700 };
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/api/state' && req.method === 'GET' && delays.state) {
      const wait = delays.state; delays.state = 0;
      setTimeout(() => handleRequest(req, res), wait);
      return;
    }
    if (pathname === '/api/project/open' && req.method === 'POST' && delays.open) {
      const wait = delays.open; delays.open = 0;
      setTimeout(() => handleRequest(req, res), wait);
      return;
    }
    handleRequest(req, res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser, page;
  try {
    browser = await launchChromium(process.env.TMG_CHROMIUM);
    page = await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('tmg-current-project',${JSON.stringify(project)});` });
    await page.send('Page.navigate', { url: origin + '/' });
    // While /api/state is still delayed, the editor exists in the DOM but the start screen covers it.
    await page.waitFor(`document.getElementById('start-screen') && document.getElementById('editor-panel') && !document.getElementById('creating-overlay') && typeof window.openPreviewTab === 'undefined'`);
    const early = await page.evaluate(`(()=>{const s=document.getElementById('start-screen');const top=document.elementFromPoint(innerWidth/2,innerHeight/2);return {display:getComputedStyle(s).display, covered:!!(top&&top.closest('#start-screen')), inline:s.getAttribute('style')||''};})()`);
    assert.equal(early.display, 'flex');
    assert.equal(early.covered, true, 'start screen is the top element before JS initialization finishes');
    // Once state is ready the restoring overlay appears (slow /api/project/open).
    await page.waitFor(`document.getElementById('creating-overlay')`);
    const loading = await page.evaluate(`(()=>{const top=document.elementFromPoint(innerWidth/2,innerHeight/2);return !!top?.closest('#creating-overlay');})()`);
    assert.equal(loading, true, 'loading overlay covers the editor during slow project restore');
    await page.waitFor(`!document.getElementById('creating-overlay') && document.getElementById('start-screen').style.display==='none'`);
    assert.equal(await page.evaluate(`window.currentProjectPath===${JSON.stringify(project)}`), true);
    assert.deepEqual(page.errors, []);
  } finally {
    try { await page?.close(); await browser?.close(); } finally {
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(base, { recursive: true, force: true });
      if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
    }
  }
});
