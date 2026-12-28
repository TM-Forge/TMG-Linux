'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const { handleRequest } = require('../server/router');
const { launchChromium } = require('../TME/tests/chromium.cjs');

test('Profiler shows app-only CPU/RAM (not system totals) and receives preview telemetry', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  const server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser, page;
  try {
    browser = await launchChromium(process.env.TMG_CHROMIUM);
    page = await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
    await page.send('Page.navigate', { url: origin + '/' });
    await page.waitFor(`document.querySelectorAll('#profiler-root .prof-card').length===5`);
    // Wait for the first app-usage SSE sample to populate.
    await page.waitFor(`document.querySelectorAll('#profiler-root .prof-card')[1]?.textContent.includes('App') && document.querySelectorAll('#profiler-root .prof-card')[3]?.textContent.includes('App')`);
    const cards = await page.evaluate(`Array.from(document.querySelectorAll('#profiler-root .prof-card')).map(c=>({label:c.querySelector('.prof-card-label').textContent,val:c.querySelector('.prof-card-val').textContent,sub:c.querySelector('.prof-card-sub').textContent,text:c.textContent}))`);
    const byLabel = Object.fromEntries(cards.map(c => [c.label, c]));
    assert.match(byLabel.CPU.val, /^\d+(\.\d+)?%$/, 'CPU value is a percentage: ' + byLabel.CPU.val);
    assert.match(byLabel.CPU.sub, /^App\b/, 'CPU sub-label identifies app-only usage: ' + byLabel.CPU.sub);
    assert.match(byLabel.RAM.val, /^\d+(\.\d+)? MB$/, 'RAM shows only the app-used MB, not used/total system memory: ' + byLabel.RAM.val);
    assert.match(byLabel.RAM.sub, /^App\b/, 'RAM sub-label identifies app-only usage: ' + byLabel.RAM.sub);
    assert.equal(/\d+\s*\/\s*\d+\s*MB/.test(byLabel.RAM.val + ' ' + byLabel.RAM.sub), false, 'system used/total memory is not shown');
    // HUD shows the same app-only metrics.
    await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'F3',bubbles:true}))`);
    await page.waitFor(`document.getElementById('tmg-perf-hud').style.display!=='none'`);
    const hud = await page.evaluate(`document.getElementById('tmg-perf-hud').textContent`);
    assert.match(hud, /CPU \d+% \| GPU .*? \| RAM \d+ MB \| Draw \d+/);
    assert.equal(/\d+\s*\/\s*\d+\s*MB/.test(hud), false);
    // Preview telemetry updates FPS/draw calls/hotspots/JS heap in the panel.
    await page.evaluate(`window.postMessage({type:'tmg-perf',fps:59.5,low1Fps:55,frameMs:16.7,drawCalls:4,jsHeapMb:12.5,hotspots:[{name:'update()',selfMs:1.2,totalMs:1.2,percent:7.2,calls:60,peakMs:2.1}]},'*')`);
    await page.waitFor(`document.querySelectorAll('#profiler-root .prof-card')[0]?.querySelector('.prof-card-val').textContent==='60' && document.querySelectorAll('#profiler-root .prof-card')[4]?.querySelector('.prof-card-val').textContent==='4'`);
    assert.match(await page.evaluate(`document.querySelectorAll('#profiler-root .prof-card')[3].querySelector('.prof-card-sub').textContent`), /JS 13 MB/);
    assert.equal(await page.evaluate(`document.querySelectorAll('#profiler-root .prof-table tbody tr').length`), 1, 'preview hotspots are listed');
    assert.match(await page.evaluate(`document.querySelector('#profiler-root .prof-table tbody tr').textContent`), /update\(\)/);
    assert.deepEqual(page.errors, []);
  } finally {
    try { await page?.close(); await browser?.close(); } finally { await new Promise(resolve => server.close(resolve)); }
  }
});


test('Preview TME runtime sends live FPS, draw calls, hotspots and JS heap to Profiler', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-preview-profiler-'));
  const project = path.join(base, 'game');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ exclude: [] }));
  fs.writeFileSync(path.join(project, 'game.tsl'), [
    'function update(dt):',
    '  pass',
    'function draw():',
    '  rect(0, 0, 100, 100, "#ff8c00")',
    'setGame({update: update, draw: draw})',
    'fps(60)',
    '',
  ].join('\n'));
  const previousHome = process.env.TMG_HOME;
  process.env.TMG_HOME = path.join(base, 'state');
  const server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser, page;
  try {
    const opened = await fetch(origin + '/api/project/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: project }) });
    assert.ok(opened.ok);
    const started = await fetch(origin + '/api/game/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project }) });
    const body = await started.text();
    const events = [...body.matchAll(/^data: (.*)$/gm)].map(m => JSON.parse(m[1]));
    const endEvent = events.reverse().find(e => e && e.type === 'end');
    assert.ok(endEvent, 'game build finishes');
    const result = JSON.parse(endEvent.data);
    assert.equal(result.success, true);
    assert.match(result.url, /^\/game\/[a-f0-9]+\/$/);
    browser = await launchChromium(process.env.TMG_CHROMIUM);
    page = await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('tmg-current-project',${JSON.stringify(project)});` });
    await page.send('Page.navigate', { url: origin + '/' });
    await page.waitFor(`window.currentProjectPath===${JSON.stringify(project)} && !document.getElementById('creating-overlay')`);
    await page.evaluate(`document.querySelector('.right-tab[data-right-tab="preview"]').click()`);
    await page.evaluate(`window.preview.loadPreview(${JSON.stringify(result.url)})`);
    await page.waitFor(`Number(document.querySelectorAll('#profiler-root .prof-card')[0]?.querySelector('.prof-card-val').textContent) > 0`);
    await page.waitFor(`document.querySelectorAll('#profiler-root .prof-table tbody tr').length >= 3`);
    const state = await page.evaluate(`(()=>{const cards=Array.from(document.querySelectorAll('#profiler-root .prof-card'));return {fps:Number(cards[0].querySelector('.prof-card-val').textContent),drawCalls:Number(cards[4].querySelector('.prof-card-val').textContent),ramSub:cards[3].querySelector('.prof-card-sub').textContent,rows:Array.from(document.querySelectorAll('#profiler-root .prof-table tbody tr')).map(r=>r.querySelector('.prof-fn').textContent)};})()`);
    assert.ok(state.fps > 0, 'preview runtime reports FPS: ' + state.fps);
    assert.ok(state.drawCalls > 0, 'preview runtime reports draw calls: ' + state.drawCalls);
    assert.match(state.ramSub, /JS \d+ MB/, 'preview JS heap appears in the app RAM breakdown');
    assert.deepEqual(state.rows.slice().sort(), ['draw()', 'render()', 'update()']);
    assert.deepEqual(page.errors, []);
  } finally {
    try { await page?.close(); await browser?.close(); } finally {
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(base, { recursive: true, force: true });
      if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
    }
  }
});
