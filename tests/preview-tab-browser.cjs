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

test('Preview opens/closes from View menu as an editor tab, many tabs stay readable, and caret matches highlighted glyphs', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-preview-tab-'));
  const project = path.join(base, 'game');
  fs.mkdirSync(project, { recursive: true });
  const code = [
    'function draw():',
    '  if hitbox(mouse.x, mouse.y, 100, 100, 120, 50):',
    '\tprint("สวัสดี")',
    '  # comment line',
    '  set x = 12345',
    ''
  ].join('\n');
  fs.writeFileSync(path.join(project, 'game.tsl'), code);
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ exclude: [] }));
  for (let i = 1; i <= 14; i++) fs.writeFileSync(path.join(project, 'file' + i + '.tsl'), 'set n' + i + ' = ' + i + '\n');
  const previousHome = process.env.TMG_HOME;
  process.env.TMG_HOME = path.join(base, 'state');
  const server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const opened = await fetch(origin + '/api/project/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: project }) });
  assert.ok(opened.ok);
  let browser, page;
  const shotDir = process.env.TMG_SCREENSHOT_DIR;
  async function screenshot(name) {
    if (!shotDir) return;
    fs.mkdirSync(shotDir, { recursive: true });
    const result = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shotDir, name), Buffer.from(result.data, 'base64'));
  }
  try {
    browser = await launchChromium(process.env.TMG_CHROMIUM);
    page = await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('tmg-current-project',${JSON.stringify(project)});` });
    await page.send('Page.navigate', { url: origin + '/' });
    await page.waitFor(`window.currentProjectPath===${JSON.stringify(project)} && !document.getElementById('creating-overlay') && typeof window.openPreviewTab==='function'`);
    await page.evaluate(`window.editor.openFile('game.tsl', ${JSON.stringify(code)}, {noFocus:true})`);
    await page.waitFor(`document.getElementById('editor-wrapper').classList.contains('active')`);

    // Preview has moved from the right sidebar to the editor tab strip.
    const initial = await page.evaluate(`(()=>({
      inEditorTabs: !!document.querySelector('#editor-tabs #preview-tab'),
      rightStaticTabs: Array.from(document.querySelectorAll('#right-panel-tabs .right-tab:not(.docs-right-tab)')).map(t=>t.dataset.rightTab),
      previewInEditor: document.getElementById('editor-container').contains(document.getElementById('preview-frame')),
      rightmostTab: Array.from(document.querySelectorAll('#editor-tabs .editor-tab')).filter(t=>t.getBoundingClientRect().width>0).sort((a,b)=>b.getBoundingClientRect().right-a.getBoundingClientRect().right)[0]?.id
    }))()`);
    assert.equal(initial.inEditorTabs, true);
    assert.deepEqual(initial.rightStaticTabs, ['explorer']);
    assert.equal(initial.previewInEditor, true);
    assert.equal(initial.rightmostTab, 'preview-tab');

    // View menu item toggles the Preview tab open/closed.
    assert.equal(await page.evaluate(`document.querySelector('#preview-tab')!==null`), true);
    await page.evaluate(`document.querySelector('.dropdown-item[data-action="toggle-preview"]').click()`);
    assert.equal(await page.evaluate(`document.getElementById('preview-tab')===null && document.querySelector('.dropdown-item[data-action="toggle-preview"]').classList.contains('active')===false`), true, 'View > Preview closes the tab');
    await page.evaluate(`document.querySelector('.dropdown-item[data-action="toggle-preview"]').click()`);
    await page.waitFor(`document.getElementById('preview-tab')?.classList.contains('active') && document.getElementById('preview-tab-content').classList.contains('active')`);
    assert.equal(await page.evaluate(`document.querySelector('.dropdown-item[data-action="toggle-preview"]').classList.contains('active') && document.getElementById('hot-reload-toggle').style.display!=='none' && document.getElementById('preview-popout').style.display!=='none'`), true, 'open Preview tab shows Hot Reload and pop-out in the editor header');

    // Run/loadPreview opens and activates Preview; switching tabs keeps the iframe mounted.
    await page.evaluate(`window.preview.loadPreview('/usage-docs.html')`);
    await page.waitFor(`document.getElementById('preview-frame').style.display==='block' && document.getElementById('preview-frame').getAttribute('src')==='/usage-docs.html'`);
    await page.evaluate(`(()=>{window._tmgPreviewWindow=document.getElementById('preview-frame').contentWindow;return true;})()`);
    await screenshot('20-tmg-preview-editor-tab.png');
    await page.evaluate(`document.getElementById('tab-game_tsl').click()`);
    await page.waitFor(`document.getElementById('editor-wrapper').classList.contains('active') && !document.getElementById('preview-tab-content').classList.contains('active') && document.getElementById('hot-reload-toggle').style.display==='none'`);
    await page.evaluate(`document.getElementById('preview-tab').click()`);
    await page.waitFor(`document.getElementById('preview-tab-content').classList.contains('active') && document.getElementById('preview-frame').getAttribute('src')==='/usage-docs.html'`);
    assert.equal(await page.evaluate(`document.getElementById('preview-frame').contentWindow===window._tmgPreviewWindow`), true, 'switching tabs does not reload/detach the preview iframe');
    // Closing the active Preview tab with its X returns to the open code file.
    await page.evaluate(`document.querySelector('#preview-tab .editor-tab-close').click()`);
    await page.waitFor(`document.getElementById('preview-tab')===null && document.getElementById('editor-wrapper').classList.contains('active') && !document.getElementById('code-editor').disabled`);
    await page.evaluate(`document.querySelector('.dropdown-item[data-action="toggle-preview"]').click()`);
    await page.waitFor(`document.getElementById('preview-tab')?.classList.contains('active') && document.getElementById('preview-tab-content').classList.contains('active')`);

    // Many tabs: compact ellipsis widths, always-visible close buttons, and the tab list menu.
    await page.evaluate(`(()=>{for(let i=1;i<=14;i++)window.editor.openFile('file'+i+'.tsl','set n'+i+' = '+i+'\\n',{noFocus:true});})()`);
    await page.waitFor(`document.querySelectorAll('#editor-tabs .editor-tab:not(.preview-file-tab)').length===15`);
    const many = await page.evaluate(`(()=>{
      const tabs=Array.from(document.querySelectorAll('#editor-tabs .editor-tab'));
      const widths=tabs.map(t=>t.getBoundingClientRect().width);
      const names=tabs.map(t=>{const n=t.querySelector('.editor-tab-name');const cs=getComputedStyle(n);return {overflow:cs.overflow, ellipsis:cs.textOverflow, whiteSpace:cs.whiteSpace};});
      const close=tabs[0].querySelector('.editor-tab-close');const closeStyle=getComputedStyle(close);
      const active=document.querySelector('#editor-tabs .editor-tab.active');
      const bar=document.getElementById('editor-tabs');
      return {count:tabs.length,maxWidth:Math.max(...widths),names,closeOpacity:Number(closeStyle.opacity),activeVisible:active.getBoundingClientRect().right<=bar.getBoundingClientRect().right+1 && active.getBoundingClientRect().left>=bar.getBoundingClientRect().left-1,overflowBtn:!!document.getElementById('editor-tabs-overflow')};
    })()`);
    assert.equal(many.count, 16);
    assert.ok(many.maxWidth <= 221, 'many tabs stay compact: ' + many.maxWidth);
    assert.ok(many.names.every(n => n.overflow === 'hidden' && n.ellipsis === 'ellipsis' && n.whiteSpace === 'nowrap'));
    assert.ok(many.closeOpacity >= 0.4, 'close buttons stay visible without hover');
    assert.equal(many.activeVisible, true, 'active tab auto-scrolls into view');
    assert.equal(many.overflowBtn, true);
    await page.evaluate(`document.getElementById('editor-tabs-overflow').click()`);
    await page.waitFor(`document.getElementById('editor-tabs-menu').style.display==='block'`);
    assert.equal(await page.evaluate(`document.querySelectorAll('#editor-tabs-menu .editor-tabs-menu-item').length`), 16);
    await screenshot('21-tmg-many-tabs-menu.png');
    await page.evaluate(`Array.from(document.querySelectorAll('#editor-tabs-menu .editor-tabs-menu-item')).find(e=>e.textContent==='file5.tsl').click()`);
    await page.waitFor(`window.editor.currentFile==='file5.tsl' && document.getElementById('editor-tabs-menu').style.display==='none'`);
    await page.evaluate(`document.querySelector('#tab-file4_tsl .editor-tab-close').click()`);
    assert.equal(await page.evaluate(`document.getElementById('tab-file4_tsl')===null`), true, 'close X works without hovering');

    // Caret and highlighted glyphs line up exactly even after bold-looking keywords, tabs and Thai text.
    await page.evaluate(`document.getElementById('tab-game_tsl').click()`);
    await page.waitFor(`window.editor.currentFile==='game.tsl' && document.getElementById('editor-wrapper').classList.contains('active')`);
    await delay(150);
    const alignment = await page.evaluate(`(()=>{
      const ta=document.getElementById('code-editor'), ov=document.getElementById('syntax-overlay');
      const code=window.editor.getFileContent('game.tsl');
      ta.focus(); ta.value=code;
      if (window._syntaxHighlight) window._syntaxHighlight.update();
      const positions=[5,20,24,42,52,65,61,79,90,107];
      const out=[];
      for (const pos of positions) {
        ta.setSelectionRange(pos,pos);
        const c=window.editor.getCaretCoordinates(pos);
        const walker=document.createTreeWalker(ov, NodeFilter.SHOW_TEXT);
        let remain=pos,node=null,off=0;
        while (walker.nextNode()) { const len=walker.currentNode.nodeValue.length||0; if (remain<=len){node=walker.currentNode;off=remain;break;} remain-=len; }
        if (!node) continue;
        const r=document.createRange();
        if (off < node.nodeValue.length) { r.setStart(node,off); r.setEnd(node,off+1); }
        else { r.setStart(node,Math.max(0,off-1)); r.setEnd(node,off); }
        const b=r.getBoundingClientRect();
        const ovx = off < node.nodeValue.length ? b.left : b.right;
        out.push({pos,dx:Math.abs(c.left-ovx),dy:Math.abs(c.top-b.top)});
      }
      const kw=getComputedStyle(document.querySelector('.hl-keyword'));
      const cm=getComputedStyle(document.querySelector('.hl-comment'));
      return {out, kwWeight:kw.fontWeight, cmStyle:cm.fontStyle};
    })()`);
    assert.equal(alignment.kwWeight, '400');
    assert.equal(alignment.cmStyle, 'normal');
    for (const sample of alignment.out) {
      assert.ok(sample.dx <= 0.75, `caret x matches glyph at ${sample.pos}: dx=${sample.dx}`);
      assert.ok(sample.dy <= 0.5, `caret y matches line at ${sample.pos}: dy=${sample.dy}`);
    }
    assert.deepEqual(page.errors, []);
  } finally {
    try { await page?.close(); await browser?.close(); } finally {
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(base, { recursive: true, force: true });
      if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
    }
  }
});
