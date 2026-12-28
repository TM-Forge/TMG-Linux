'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { handleRequest } = require('../server/router');
const { launchChromium } = require('../TME/tests/chromium.cjs');
const root = path.resolve(__dirname, '..');

test('TMG language files tmg.en/tmg.th, TMG Settings language switch and automatic .th/code detection', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-lang-state-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-lang-project-'));
  fs.writeFileSync(path.join(project, 'game.tsl'), 'fps(60)\n');
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ exclude: [] }));
  const previousHome = process.env.TMG_HOME;
  process.env.TMG_HOME = stateDir;
  const server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser, page;
  const extraLang = path.join(root, 'public/lang/tmg.zz');
  try {
    const listRes = await fetch(origin + '/api/languages');
    assert.equal(listRes.status, 200);
    const list = await listRes.json();
    assert.equal(list.default, 'en');
    assert.ok(list.languages.some(l => l.code === 'en' && l.name === 'English'), 'tmg.en is detected');
    assert.ok(list.languages.some(l => l.code === 'th' && l.name === 'ไทย'), 'tmg.th is detected automatically');
    const thRes = await fetch(origin + '/api/language/th');
    assert.equal(thRes.status, 200);
    const thData = await thRes.json();
    assert.equal(thData.strings['menu.file'], 'ไฟล์');
    assert.equal((await fetch(origin + '/api/language/xx')).status, 404);
    assert.equal((await fetch(origin + '/api/language/..%2Fsecret')).status, 404);

    // Drop a new language file (with a .zz suffix): it must appear without code changes or restart.
    fs.writeFileSync(extraLang, JSON.stringify({ name: 'Zed', locale: 'zz', strings: { 'menu.file': 'ZedFile' } }));
    const more = await (await fetch(origin + '/api/languages')).json();
    assert.ok(more.languages.some(l => l.code === 'zz'), 'new language file is auto-detected');
    const zz = await (await fetch(origin + '/api/language/zz')).json();
    assert.equal(zz.strings['menu.file'], 'ZedFile');
    fs.rmSync(extraLang, { force: true });
    const after = await (await fetch(origin + '/api/languages')).json();
    assert.equal(after.languages.some(l => l.code === 'zz'), false, 'removed language file disappears automatically');

    browser = await launchChromium(process.env.TMG_CHROMIUM);
    page = await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    await page.send('Page.navigate', { url: origin + '/' });
    await page.waitFor(`window.TmgI18n && window.TmgI18n.ready && window.TmgI18n.code === 'en' && typeof window.showDocs === 'function'`);
    await page.waitFor(`document.querySelector('.menu-item[data-menu="file"]').textContent === 'File'`);
    assert.equal(await page.evaluate(`document.querySelector('#start-new-project').textContent`), 'New Project');
    assert.equal(await page.evaluate(`document.querySelectorAll('#dropdown-file [data-action="app-settings"]').length`), 1, 'File menu has TMG Settings');

    // Open docs in English before switching language; docs must re-render too.
    await page.evaluate(`showDocs('usage')`);
    await page.waitFor(`document.querySelector('.docs-page:not([hidden]) .docs-page-body h2')`);
    const englishDocHeading = await page.evaluate(`document.querySelector('.docs-page:not([hidden]) .docs-page-body h2').textContent`);
    assert.match(englishDocHeading, /What is TMG/i);

    // Open TMG Settings and switch to Thai via the custom language dropdown.
    await page.evaluate(`handleMenuAction('app-settings')`);
    await page.waitFor(`document.querySelector('#app-settings #tmg-language-select') && document.querySelectorAll('#app-settings #tmg-language-menu .custom-dropdown-item').length >= 2`);
    assert.equal(await page.evaluate(`document.querySelector('#app-settings select#tmg-language-select')===null && document.querySelector('#app-settings .custom-dropdown')!==null`),true,'language selector uses the custom dropdown');
    const settingsSection = await page.evaluate(`(()=>{const cs=getComputedStyle(document.querySelector('#app-settings .project-settings-section'));return {borderTop:cs.borderTopWidth,paddingTop:cs.paddingTop,marginTop:cs.marginTop};})()`);
    assert.equal(settingsSection.borderTop, '0px', 'TMG Settings has no divider line above Display language');
    assert.equal(settingsSection.paddingTop, '0px');
    assert.equal(settingsSection.marginTop, '0px');
    const options = await page.evaluate(`Array.from(document.querySelectorAll('#app-settings #tmg-language-menu .custom-dropdown-item')).map(o=>o.dataset.value + ':' + o.textContent)`);
    assert.ok(options.some(o => o.startsWith('en:English')));
    assert.ok(options.some(o => o.startsWith('th:ไทย')));
    await page.evaluate(`document.querySelector('#app-settings #tmg-language-menu .custom-dropdown-item[data-value="th"]').click()`);
    await page.waitFor(`window.TmgI18n.code === 'th' && document.querySelector('.menu-item[data-menu="file"]').textContent === 'ไฟล์'`);
    await page.waitFor(`document.querySelector('.docs-page:not([hidden]) .docs-page-body h2') && document.querySelector('.docs-page:not([hidden]) .docs-page-body h2').textContent !== ${JSON.stringify(englishDocHeading)}`);
    assert.match(await page.evaluate(`document.querySelector('.docs-page:not([hidden]) .docs-page-body h2').textContent`), /TMG/);
    await page.evaluate(`document.querySelector('.dropdown-item[data-docs="api"]').click()`);
    await page.waitFor(`document.querySelector('.docs-page:not([hidden]) .api-entry')`);
    assert.equal(await page.evaluate(`document.querySelector('.docs-page:not([hidden]) .api-return').textContent.includes('ค่าที่คืน')`), true, 'API docs labels and descriptions follow the selected language');
    assert.equal(await page.evaluate(`document.querySelector('#start-new-project').textContent`), 'สร้างโปรเจกต์ใหม่');
    assert.equal(await page.evaluate(`document.querySelector('#app-settings .modal-title').textContent`), 'ตั้งค่า TMG');
    assert.equal(await page.evaluate(`document.documentElement.lang`), 'th');
    await page.waitFor(`window.TmgJsonState.getItem('tmg-language') === 'th'`);
    await page.evaluate(`window.TmgJsonState.flush()`);
    await page.evaluate(`document.querySelector('#app-settings [data-action="close"]').click()`);

    // Language choice survives a reload.
    await page.send('Page.navigate', { url: origin + '/' });
    await page.waitFor(`window.TmgI18n && window.TmgI18n.ready && window.TmgI18n.code === 'th'`);
    await page.waitFor(`document.querySelector('.menu-item[data-menu="file"]').textContent === 'ไฟล์'`);
    assert.equal(await page.evaluate(`document.querySelector('#start-open-project').textContent`), 'เปิดโปรเจกต์');

    // Switch back to English; UI updates immediately and persists.
    await page.evaluate(`window.TmgI18n.setLanguage('en')`);
    await page.waitFor(`document.querySelector('.menu-item[data-menu="file"]').textContent === 'File'`);
    assert.equal(await page.evaluate(`document.querySelector('#start-open-project').textContent`), 'Open Project');
    await page.evaluate(`window.TmgJsonState.flush()`);
    assert.deepEqual(page.errors, []);
  } finally {
    try { await page?.close(); await browser?.close(); } finally {
      fs.rmSync(extraLang, { force: true });
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(stateDir, { recursive: true, force: true });
      fs.rmSync(project, { recursive: true, force: true });
      if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
    }
  }
});
