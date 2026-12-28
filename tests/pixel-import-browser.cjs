'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const zlib = require('node:zlib');
const { handleRequest } = require('../server/router');
const { launchChromium } = require('../TME/tests/chromium.cjs');

function makePng(w, h) {
  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return (c ^ 0xffffffff) >>> 0;
  }
  function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  }
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const i = y * (w * 4 + 1) + 1 + x * 4;
      raw[i] = 255; raw[i + 1] = 0; raw[i + 2] = 0; raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('Pixel Import PNG grows the paper to fit large images and centers smaller ones', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-pixel-import-'));
  const project = path.join(base, 'game');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'game.tsl'), 'fps(60)\n');
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ exclude: [] }));
  fs.writeFileSync(path.join(project, 'big.png'), makePng(160, 80));
  const previousHome = process.env.TMG_HOME;
  process.env.TMG_HOME = path.join(base, 'state');
  const server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const open = await fetch(origin + '/api/project/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: project }) });
  assert.ok(open.ok);
  let browser, page;
  try {
    browser = await launchChromium(process.env.TMG_CHROMIUM);
    page = await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('tmg-current-project',${JSON.stringify(project)});` });
    await page.send('Page.navigate', { url: origin + '/tool/pixel/index.html' });
    await page.waitFor(`window.TmgOpenDialog && document.readyState==='complete'`);
    await new Promise(resolve => setTimeout(resolve, 250));
    await page.evaluate(`document.getElementById('start-new').click()`);
    await page.waitFor(`!document.getElementById('size-overlay').hidden`);
    await page.evaluate(`document.getElementById('input-width').value='32';document.getElementById('input-height').value='32';document.getElementById('size-create').click()`);
    await page.waitFor(`document.getElementById('display-canvas').width===32 && document.getElementById('display-canvas').height===32 && document.getElementById('size-overlay').hidden`);
    await page.evaluate(`document.querySelector('[data-act="import"]').click()`);
    await page.waitFor(`Array.from(document.querySelectorAll('#tmg-open-overlay .open-entry')).some(x=>x.textContent.includes('big.png'))`);
    await page.evaluate(`(()=>{const b=Array.from(document.querySelectorAll('#tmg-open-overlay .open-entry')).find(x=>x.textContent.includes('big.png'));b.click();})()`);
    await page.waitFor(`document.querySelector('#tmg-open-overlay [data-act="open"]')?.disabled===false`);
    await page.evaluate(`document.querySelector('#tmg-open-overlay [data-act="open"]').click()`);
    await page.waitFor(`!document.getElementById('tmg-open-overlay')`);
    await page.waitFor(`document.querySelectorAll('#layer-list .layer-row').length===2`);
    const result = await page.evaluate(`(()=>{const c=document.getElementById('display-canvas');const px=Array.from(c.getContext('2d').getImageData(80,40,1,1).data);return {w:c.width,h:c.height,iw:document.getElementById('input-width').value,ih:document.getElementById('input-height').value,layers:document.querySelectorAll('#layer-list .layer-row').length,center:px};})()`);
    assert.equal(result.w, 160, 'paper width grows to fit the 160px image');
    assert.equal(result.h, 80, 'paper height grows to fit the 80px image');
    assert.equal(result.iw, '160');
    assert.equal(result.ih, '80');
    assert.equal(result.layers, 2, 'imported picture creates a new layer');
    assert.equal(result.center[0] > 200 && result.center[3] > 0, true, 'imported picture is placed on the expanded paper: ' + result.center);
    assert.deepEqual(page.errors, []);
  } finally {
    try { await page?.close(); await browser?.close(); } finally {
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(base, { recursive: true, force: true });
      if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
    }
  }
});
