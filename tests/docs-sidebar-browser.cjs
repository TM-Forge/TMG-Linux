'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { handleRequest } = require('../server/router');
const { launchChromium } = require('../TME/tests/chromium.cjs');

test('Docs open as right-sidebar tabs beside Explorer/Preview and stay visible while editing', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-docs-sidebar-'));
  const project = path.join(base, 'game');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'game.tsl'), 'fps(60)\n');
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ exclude: [] }));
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
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('tmg-current-project',${JSON.stringify(project)});` });
    await page.send('Page.navigate', { url: origin + '/' });
    await page.waitFor(`window.currentProjectPath===${JSON.stringify(project)} && !document.getElementById('creating-overlay') && typeof window.showDocs==='function'`);

    // Open a code file, then open docs: the editor must remain visible.
    await page.evaluate(`window.editor.openFile('game.tsl','fps(60)\\n',{noFocus:true})`);
    await page.waitFor(`document.getElementById('editor-wrapper').classList.contains('active') && !document.getElementById('code-editor').disabled`);
    await page.evaluate(`showDocs('tsl')`);
    await page.waitFor(`document.querySelector('#right-docs-view .docs-page:not([hidden]) .docs-page-body h2')`);
    const sidebar = await page.evaluate(`(()=>{const tabs=document.getElementById('right-panel-tabs');const docTab=document.getElementById('docs-tab-tsl');const edTab=document.getElementById('editor-tabs').querySelector('#docs-tab-tsl');const rv=document.getElementById('right-docs-view').getBoundingClientRect();const pw=document.getElementById('right-panel').getBoundingClientRect();const ed=document.getElementById('code-editor');return {inRight:!!tabs&&tabs.contains(docTab),docTabClass:docTab?.className||'',close:!!docTab?.querySelector('.right-tab-close'),inEditor:!!edTab,rightContent:document.getElementById('docs-tab-content').classList.contains('active'),rightViewActive:document.querySelector('#right-docs-view .docs-page:not([hidden])')?.dataset.docsType,width:rv.width,panelWidth:pw.width,editorVisible:ed.getBoundingClientRect().width>100&&!ed.disabled,staticTabs:Array.from(tabs.querySelectorAll('.right-tab:not(.docs-right-tab)')).map(t=>t.dataset.rightTab)};})()`);
    assert.equal(sidebar.inRight, true, 'docs tab is in the right-panel tab strip');
    assert.match(sidebar.docTabClass, /docs-right-tab/);
    assert.equal(sidebar.close, true);
    assert.equal(sidebar.inEditor, false, 'docs do not open as editor-file tabs');
    assert.equal(sidebar.rightContent, true);
    assert.equal(sidebar.rightViewActive, 'tsl');
    assert.ok(sidebar.width > 200, 'docs render inside the right sidebar: ' + sidebar.width);
    assert.equal(sidebar.editorVisible, true, 'the code editor stays usable beside docs');
    assert.deepEqual(sidebar.staticTabs, ['explorer']);

    // Multiple docs tabs live beside Explorer/Preview; static tabs hide docs without losing pages.
    await page.evaluate(`showDocs('tme')`);
    await page.waitFor(`document.querySelector('#right-docs-view .docs-page:not([hidden])')?.dataset.docsType==='tme'`);
    assert.equal(await page.evaluate(`document.querySelectorAll('#right-panel-tabs .docs-right-tab').length`), 2);
    await page.evaluate(`document.getElementById('docs-tab-tsl').click()`);
    await page.waitFor(`document.querySelector('#right-docs-view .docs-page:not([hidden])')?.dataset.docsType==='tsl'`);
    assert.equal(await page.evaluate(`document.getElementById('docs-tab-tsl').classList.contains('active') && document.getElementById('docs-tab-tme').classList.contains('active')===false`), true);
    await page.evaluate(`document.getElementById('preview-tab').click()`);
    assert.equal(await page.evaluate(`document.getElementById('preview-tab-content').classList.contains('active') && document.getElementById('editor-container').contains(document.getElementById('preview-frame')) && document.getElementById('docs-tab-content').classList.contains('active') && document.querySelectorAll('#right-docs-view .docs-page').length===2`), true, 'Preview lives in the editor area while right-sidebar docs pages stay mounted');
    await page.evaluate(`document.getElementById('tab-game_tsl').click()`);
    await page.waitFor(`document.getElementById('editor-wrapper').classList.contains('active') && !document.getElementById('code-editor').disabled`);
    await page.evaluate(`document.getElementById('docs-tab-tsl').click()`);
    await page.waitFor(`document.getElementById('docs-tab-content').classList.contains('active') && document.querySelector('#right-docs-view .docs-page:not([hidden])')?.dataset.docsType==='tsl'`);

    // Closing tabs switches back to Explorer; closing active docs leaves the file open.
    await page.evaluate(`document.querySelector('#docs-tab-tme .right-tab-close').click()`);
    assert.equal(await page.evaluate(`document.getElementById('docs-tab-tme')===null && document.getElementById('docs-tab-tsl')!==null`), true);
    await page.evaluate(`document.querySelector('#docs-tab-tsl .right-tab-close').click()`);
    assert.equal(await page.evaluate(`document.querySelector('.right-tab.active')?.dataset.rightTab==='explorer' && !document.getElementById('docs-tab-content').classList.contains('active') && document.getElementById('editor-wrapper').classList.contains('active') && !document.getElementById('code-editor').disabled`), true);

    // Tools still open in the editor overlay while docs stay in the sidebar.
    await page.evaluate(`showDocs('tsl')`);
    await page.waitFor(`document.querySelector('#right-docs-view .docs-page:not([hidden])')?.dataset.docsType==='tsl'`);
    await page.evaluate(`showDocs('tool-pixel')`);
    await page.waitFor(`document.querySelector('#docs-view iframe')?.contentDocument?.getElementById('topbar')`);
    assert.equal(await page.evaluate(`document.querySelector('#editor-tabs #docs-tab-tool-pixel')!==null && document.querySelector('#docs-tab-tsl').classList.contains('right-tab') && document.getElementById('docs-view').classList.contains('active') && document.getElementById('docs-tab-content').classList.contains('active')`), true, 'tool overlay and docs sidebar coexist');

    // Persist active right sidebar docs tab + open files across reload.
    await page.evaluate(`window.editor.openFile('game.tsl','fps(60)\\n',{noFocus:true}); showDocs('tsl'); showDocs('usage'); document.getElementById('docs-tab-tsl').click(); saveUIState()`);
    await page.waitFor(`document.querySelector('#right-docs-view .docs-page:not([hidden])')?.dataset.docsType==='tsl'`);
    await page.evaluate(`window.TmgJsonState.flush()`);
    await page.send('Page.navigate', { url: origin + '/' });
    await page.waitFor(`window.currentProjectPath===${JSON.stringify(project)} && !document.getElementById('creating-overlay')`);
    await page.waitFor(`document.getElementById('docs-tab-tsl')?.classList.contains('active') && document.querySelector('#right-docs-view .docs-page:not([hidden])')?.dataset.docsType==='tsl'`);
    assert.equal(await page.evaluate(`document.getElementById('docs-tab-content').classList.contains('active') && document.getElementById('docs-tab-usage')!==null && document.querySelector('.right-tab.active')?.dataset.docsType==='tsl'`), true, 'active sidebar docs tab restores after reload');
    await page.evaluate(`onAllTabsClosed()`);
    assert.equal(await page.evaluate(`document.querySelectorAll('.docs-page').length===0 && document.querySelector('.right-tab.active')?.dataset.rightTab==='explorer' && document.getElementById('preview-tab')===null`), true, 'closing all tabs resets docs, preview and the right panel tab');
    assert.deepEqual(page.errors, []);
  } finally {
    try { await page?.close(); await browser?.close(); } finally {
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(base, { recursive: true, force: true });
      if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
    }
  }
});
