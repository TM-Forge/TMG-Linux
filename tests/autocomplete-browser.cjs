'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { handleRequest } = require('../server/router');
const { launchChromium } = require('../TME/tests/chromium.cjs');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('Autocomplete exposes hitbox/checkhit and signature help tracks every argument', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-autocomplete-ui-'));
  const project = path.join(base, 'game');
  fs.mkdirSync(project, { recursive: true });
  const code = '# autocomplete + signature help fixture\nset playerX = 10\n';
  fs.writeFileSync(path.join(project, 'game.tsl'), code);
  fs.writeFileSync(path.join(project, 'hero.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ exclude: [] }));
  const previousHome = process.env.TMG_HOME;
  process.env.TMG_HOME = path.join(base, 'state');
  const server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const open = await fetch(origin + '/api/project/open', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: project })
  });
  assert.ok(open.ok);
  let browser, page;
  const shotDir = process.env.TMG_SCREENSHOT_DIR;
  async function screenshot(name) {
    if (!shotDir) return;
    fs.mkdirSync(shotDir, { recursive: true });
    const result = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shotDir, name), Buffer.from(result.data, 'base64'));
  }
  async function type(text) {
    await page.send('Input.insertText', { text });
  }
  async function editorValue(value, caret = value.length) {
    await page.evaluate(`(()=>{const ta=document.getElementById('code-editor');ta.focus();ta.value=${JSON.stringify(value)};ta.setSelectionRange(${caret},${caret});})()`);
  }
  try {
    browser = await launchChromium(process.env.TMG_CHROMIUM);
    page = await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('tmg-current-project',${JSON.stringify(project)});` });
    await page.send('Page.navigate', { url: origin + '/' });
    await page.waitFor(`window.currentProjectPath===${JSON.stringify(project)} && !document.getElementById('creating-overlay') && typeof window.editor.openFile==='function'`);
    await page.evaluate(`window.editor.openFile('game.tsl', ${JSON.stringify(code)}, {noFocus:true})`);
    await page.waitFor(`document.getElementById('code-editor').value.includes('fixture')`);
    await page.waitFor(`Array.isArray(window.tmeApiCompletionItems) && window.tmeApiCompletionItems.some(i=>i.label==='hitbox' && i.parameters && i.parameters.length===6) && window.tmeApiCompletionItems.some(i=>i.label==='checkhit' && i.parameters && i.parameters.length===8)`);

    // No popup where a suggestion cannot be inserted: comments and mid-word.
    await editorValue('# hitb');
    await type('b');
    await delay(250);
    assert.equal(await page.evaluate(`document.getElementById('autocomplete-widget').style.display`), 'none', 'no autocomplete inside a comment');
    await editorValue('hitbox', 2);
    await page.evaluate(`document.getElementById('code-editor').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await delay(200);
    assert.equal(await page.evaluate(`document.getElementById('autocomplete-widget').style.display`), 'none', 'no autocomplete in the middle of an identifier');

    // Asset suggestions inside strings still appear and insert the full path.
    await editorValue('');
    await type('image("he');
    await page.waitFor(`document.getElementById('autocomplete-widget').style.display==='block' && [...document.querySelectorAll('.autocomplete-label')].some(e=>e.textContent==='hero.png')`);
    await page.evaluate(`document.querySelector('.autocomplete-item').click()`);
    await page.waitFor(`document.getElementById('autocomplete-widget').style.display==='none'`);
    assert.equal(await page.evaluate(`document.getElementById('code-editor').value`), 'image("hero.png');

    // Full names must stay in autocomplete (previously exact matches were filtered out).
    await editorValue('');
    await type('hitb');
    await page.waitFor(`document.getElementById('autocomplete-widget').style.display==='block' && [...document.querySelectorAll('.autocomplete-label')].some(e=>e.textContent==='hitbox')`);
    await type('ox');
    await page.waitFor(`document.getElementById('autocomplete-widget').style.display==='block' && document.querySelector('.autocomplete-label')?.textContent==='hitbox'`);
    const hitboxDetail = await page.evaluate(`document.querySelector('.autocomplete-detail').textContent`);
    assert.match(hitboxDetail, /hitbox\(x, y, boxX, boxY, boxWidth, boxHeight\)/);
    await screenshot('17-tmg-autocomplete-hitbox.png');
    await page.evaluate(`document.querySelector('.autocomplete-item').click()`);
    assert.equal(await page.evaluate(`document.getElementById('code-editor').value`), 'hitbox(');
    await page.waitFor(`document.getElementById('signature-widget').style.display==='block'`);
    let sig = await page.evaluate(`({html:document.getElementById('signature-widget').innerHTML, count:document.querySelectorAll('#signature-widget .signature-parameter').length, current:document.querySelector('#signature-widget .signature-parameter.current')?.dataset.index})`);
    assert.equal(sig.count, 6);
    assert.match(sig.html, /hitbox\(x, y, boxX, boxY, boxWidth, boxHeight\)/);
    assert.equal(sig.current, '0');

    // Function-help popup must stack clear of the autocomplete popup when both are open.
    await page.evaluate(`window.showAutocomplete(document.getElementById('code-editor').selectionStart)`);
    await page.waitFor(`document.getElementById('autocomplete-widget').style.display==='block'`);
    const popups = await page.evaluate(`(()=>{const a=document.getElementById('autocomplete-widget').getBoundingClientRect(),s=document.getElementById('signature-widget').getBoundingClientRect();return {a:[a.left,a.top,a.right,a.bottom],s:[s.left,s.top,s.right,s.bottom],overlap:!(a.right<=s.left||s.right<=a.left||a.bottom<=s.top||s.bottom<=a.top)};})()`);
    assert.equal(popups.overlap, false, 'signature help does not overlap autocomplete: ' + JSON.stringify(popups));
    await page.evaluate(`window.hideAutocomplete()`);
    await page.waitFor(`document.getElementById('autocomplete-widget').style.display==='none'`);

    // Signature help must survive dotted/string arguments and advance on every comma.
    await type('mouse.x');
    await page.waitFor(`document.getElementById('signature-widget').style.display==='block' && document.querySelector('#signature-widget .signature-parameter.current')?.dataset.index==='0'`);
    for (let next = 1; next < 6; next++) {
      await type(', ');
      await page.waitFor(`document.getElementById('signature-widget').style.display==='block' && document.querySelector('#signature-widget .signature-parameter.current')?.dataset.index==='${next}'`);
      await type(next === 1 ? 'mouse.y' : String(next * 10));
      await delay(110);
      const still = await page.evaluate(`({visible:document.getElementById('signature-widget').style.display==='block', current:document.querySelector('#signature-widget .signature-parameter.current')?.dataset.index})`);
      assert.equal(still.visible, true, `signature help stays visible for hitbox argument ${next + 1}`);
      assert.equal(still.current, String(next));
    }
    await type(')');
    await page.waitFor(`document.getElementById('signature-widget').style.display==='none'`);

    // checkhit is suggested even when typed completely, and its 8 parameters advance.
    await editorValue('');
    await type('checkhit');
    await page.waitFor(`document.getElementById('autocomplete-widget').style.display==='block' && document.querySelector('.autocomplete-label')?.textContent==='checkhit'`);
    await page.evaluate(`document.querySelector('.autocomplete-item').click()`);
    await page.waitFor(`document.getElementById('signature-widget').style.display==='block' && document.querySelectorAll('#signature-widget .signature-parameter').length===8`);
    assert.match(await page.evaluate(`document.getElementById('signature-widget').innerHTML`), /checkhit\(ax, ay, aw, ah, bx, by, bw, bh\)/);
    await type('0, 0, 10, 10, 9, 9,');
    await page.waitFor(`document.getElementById('signature-widget').style.display==='block' && document.querySelector('#signature-widget .signature-parameter.current')?.dataset.index==='6'`);
    assert.equal(await page.evaluate(`document.querySelectorAll('#signature-widget .signature-parameter').length`), 8);
    await screenshot('18-tmg-signature-checkhit.png');
    await type(' 10, 10)');
    await page.waitFor(`document.getElementById('signature-widget').style.display==='none'`);

    // Strings containing commas/parentheses do not break the active parameter hint.
    await editorValue('');
    await type('image(');
    await type('"assets/a,b(1).png", 10, 20');
    await page.waitFor(`document.getElementById('signature-widget').style.display==='block' && document.querySelector('#signature-widget .signature-parameter.current')?.dataset.index==='2'`);
    assert.ok((await page.evaluate(`document.querySelectorAll('#signature-widget .signature-parameter').length`)) >= 3);
    assert.deepEqual(page.errors, []);
  } finally {
    try { await page?.close(); await browser?.close(); } finally {
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(base, { recursive: true, force: true });
      if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
    }
  }
});
