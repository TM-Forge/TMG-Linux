'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { handleRequest } = require('../server/router');
const { launchChromium } = require('../TME/tests/chromium.cjs');

test('Editor layers share exact metrics, scroll in lockstep, and behave like VS Code editing', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-editor-ui-'));
  const project = path.join(base, 'game');
  fs.mkdirSync(project, { recursive: true });
  const lines = Array.from({ length: 120 }, (_, i) => 'line ' + (i + 1) + (i === 1 ? '\tpass' : ''));
  lines[49] = 'set long = ' + 'x'.repeat(300);
  const code = lines.join('\n') + '\n';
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
  try {
    browser = await launchChromium(process.env.TMG_CHROMIUM);
    page = await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('tmg-current-project',${JSON.stringify(project)});` });
    await page.send('Page.navigate', { url: origin + '/' });
    await page.waitFor(`window.currentProjectPath===${JSON.stringify(project)} && !document.getElementById('creating-overlay') && typeof window.editor.openFile==='function'`);
    await page.evaluate(`window.editor.openFile('game.tsl', ${JSON.stringify(code)}, {noFocus:true})`);
    await page.waitFor(`document.getElementById('code-editor').value.includes('line 120')`);
    assert.ok((await page.evaluate(`document.getElementById('status-file-path').textContent`)).includes('game.tsl'), 'opening a file shows its path in the status bar');

    // 1) Textarea, highlight layer and gutter use exact same metrics.
    const metrics = await page.evaluate(`(()=>{const ta=document.getElementById('code-editor'),ov=document.getElementById('syntax-overlay'),ln=document.getElementById('line-numbers-inner');const props=['fontFamily','fontSize','lineHeight','letterSpacing','wordSpacing','whiteSpace','overflowWrap','wordBreak','tabSize','fontKerning','fontVariantLigatures','paddingTop','paddingLeft','paddingBottom'];const a=getComputedStyle(ta),b=getComputedStyle(ov),c=getComputedStyle(ln);const diffs={};for(const p of props){if(a[p]!==b[p])diffs['ta/ov '+p]=[a[p],b[p]];if(a[p]!==c[p] && p!=='paddingLeft')diffs['ta/ln '+p]=[a[p],c[p]];}return {diffs,wrapAttr:ta.getAttribute('wrap'),taWidth:ta.scrollWidth,ovWidth:ov.scrollWidth,lineNumbersInner:!!document.getElementById('line-numbers-inner'),statusText:document.getElementById('tool-pos').textContent};})()`);
    assert.deepEqual(metrics.diffs, {}, 'textarea, syntax layer and line-number gutter share identical metrics');
    assert.equal(metrics.wrapAttr, 'off');
    assert.ok(Math.abs(metrics.taWidth - metrics.ovWidth) <= 1, 'tabs and long lines measure identically in textarea and highlight layer: ' + metrics.taWidth + ' vs ' + metrics.ovWidth);
    assert.equal(metrics.lineNumbersInner, true);
    assert.equal(metrics.statusText, 'Ln 1, Col 1', 'cursor starts at Ln 1, Col 1');

    // 2) At maximum vertical + horizontal scroll (horizontal scrollbar shrinks
    // textarea clientHeight), the last gutter line still lines up exactly.
    const scroll = await page.evaluate(`(()=>{const ta=document.getElementById('code-editor'),ov=document.getElementById('syntax-overlay'),inner=document.getElementById('line-numbers-inner');ta.scrollTop=ta.scrollHeight;ta.scrollLeft=ta.scrollWidth;ta.dispatchEvent(new Event('scroll'));const cs=getComputedStyle(ta);const lh=parseFloat(cs.lineHeight),pt=parseFloat(cs.paddingTop);const last=inner.querySelector('[data-line="120"]');const expected=ta.getBoundingClientRect().top+pt+119*lh-ta.scrollTop;return {taTop:ta.scrollTop,ovTop:ov.scrollTop,taLeft:ta.scrollLeft,ovLeft:ov.scrollLeft,lastTop:last.getBoundingClientRect().top,expected,taClientH:ta.clientHeight,taScrollH:ta.scrollHeight};})()`);
    assert.equal(scroll.taTop, scroll.ovTop, 'highlight layer follows vertical scroll');
    assert.equal(scroll.taLeft, scroll.ovLeft, 'highlight layer follows horizontal scroll');
    assert.ok(Math.abs(scroll.lastTop - scroll.expected) < 1, 'gutter line 120 aligns at bottom with horizontal scrollbar: ' + JSON.stringify(scroll));

    // 3) Typing at the scrolled bottom keeps layers in sync and updates Ln/Col.
    await page.evaluate(`(()=>{const ta=document.getElementById('code-editor');ta.focus();const end=ta.value.length;ta.setSelectionRange(end,end);})()`);
    await page.send('Input.insertText', { text: 'Z' });
    await page.waitFor(`document.getElementById('code-editor').value.endsWith('Z')`);
    const afterType = await page.evaluate(`(()=>{const ta=document.getElementById('code-editor'),ov=document.getElementById('syntax-overlay'),inner=document.getElementById('line-numbers-inner');const cs=getComputedStyle(ta);const lh=parseFloat(cs.lineHeight),pt=parseFloat(cs.paddingTop);const last=inner.querySelector('[data-line="121"]');const expected=ta.getBoundingClientRect().top+pt+120*lh-ta.scrollTop;return {taTop:ta.scrollTop,ovTop:ov.scrollTop,lastTop:last.getBoundingClientRect().top,expected,status:document.getElementById('tool-pos').textContent};})()`);
    assert.equal(afterType.taTop, afterType.ovTop);
    assert.ok(Math.abs(afterType.lastTop - afterType.expected) < 1, 'new gutter line 121 stays aligned after typing');
    assert.equal(afterType.status, 'Ln 121, Col 2');

    // 4) VS Code-like Enter / Tab / Shift+Tab / selection replacement / undo-redo.
    const editing = await page.evaluate(`(()=>{
      const ta=document.getElementById('code-editor');
      const dispatch=opts=>ta.dispatchEvent(new KeyboardEvent('keydown',Object.assign({bubbles:true,cancelable:true},opts)));
      const result={};
      const set=(value,start,end)=>{ta.value=value;ta.setSelectionRange(start,end===undefined?start:end);};
      set('if x:',5); dispatch({key:'Enter'}); result.enterColon=ta.value;
      set('abc\\ndef',1,5); dispatch({key:'Enter'}); result.enterSelection=ta.value;
      set('abc\\ndef',1); dispatch({key:'Tab'}); result.tabLine=ta.value; result.tabCaret=ta.selectionStart;
      set('aa\\nbb\\ncc',1,4); dispatch({key:'Tab'}); result.tabMulti=ta.value; result.tabMultiSel=[ta.selectionStart,ta.selectionEnd];
      set('  aa\\n    bb',8,9); dispatch({key:'Tab',shiftKey:true}); result.outdent=ta.value;
      set('abc',1); dispatch({key:'Tab'}); dispatch({key:'z',ctrlKey:true}); result.undo=ta.value; result.undoSel=[ta.selectionStart,ta.selectionEnd];
      dispatch({key:'z',ctrlKey:true,shiftKey:true}); result.redo=ta.value;
      // 1 tab = 4 spaces; Tab-created indent is deleted by Backspace as a unit.
      set('',0); dispatch({key:'Tab'}); result.tabEmpty=ta.value;
      dispatch({key:'Backspace'}); result.tabEmptyBack=ta.value;
      set('',0); dispatch({key:'Tab'}); dispatch({key:'Tab'}); result.tabTwo=ta.value;
      dispatch({key:'Backspace'}); result.tabTwoBack=ta.value;
      dispatch({key:'Backspace'}); result.tabTwoBackAll=ta.value;
      set('abc',0); dispatch({key:'Tab'}); result.tabAtLineStart=ta.value;
      dispatch({key:'Backspace'}); result.tabAtLineStartBack=ta.value;
      return result;
    })()`);
    assert.equal(editing.enterColon, 'if x:\n    ');
    assert.equal(editing.enterSelection, 'a\nef');
    assert.equal(editing.tabLine, '    abc\ndef');
    assert.equal(editing.tabCaret, 5);
    assert.equal(editing.tabMulti, '    aa\n    bb\ncc');
    assert.deepEqual(editing.tabMultiSel, [5, 12]);
    assert.equal(editing.outdent, '  aa\nbb');
    assert.equal(editing.undo, 'abc');
    assert.equal(editing.redo, '    abc');
    assert.equal(editing.tabEmpty, '    ');
    assert.equal(editing.tabEmptyBack, '');
    assert.equal(editing.tabTwo, '        ');
    assert.equal(editing.tabTwoBack, '    ');
    assert.equal(editing.tabTwoBackAll, '');
    assert.equal(editing.tabAtLineStart, '    abc');
    assert.equal(editing.tabAtLineStartBack, 'abc');

    // Manually typed spaces are not tab-generated: real Backspace deletes them
    // one at a time instead of jumping a whole 4-space indentation unit.
    await page.evaluate(`(()=>{const ta=document.getElementById('code-editor');ta.focus();ta.value='    x';ta.setSelectionRange(4,4);ta.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    for (let remaining = 3; remaining >= 0; remaining--) {
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
      await page.waitFor(`document.getElementById('code-editor').value === ${JSON.stringify(' '.repeat(remaining) + 'x')}`);
    }

    // 5) Caret measurement uses tabs/padding/scroll and matches autocomplete placement.
    const caret = await page.evaluate(`(()=>{const ta=document.getElementById('code-editor');ta.value='\\t\\tpri';ta.setSelectionRange(5,5);const c=window.editor.getCaretCoordinates(5);const cs=getComputedStyle(ta);const r=ta.getBoundingClientRect();const lh=parseFloat(cs.lineHeight),pt=parseFloat(cs.paddingTop);return {coords:c,top:r.top+pt+0*lh,lineHeight:lh,leftPad:parseFloat(cs.paddingLeft),tabSize:parseInt(cs.tabSize,10)};})()`);
    assert.ok(caret.coords.left > caret.leftPad + 10, 'tab-indented caret is measured past the tab stops');
    assert.ok(Math.abs(caret.coords.top - caret.top) < 1);
    assert.equal(caret.coords.lineHeight, caret.lineHeight);
    assert.deepEqual(page.errors, []);
  } finally {
    try { await page?.close(); await browser?.close(); } finally {
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(base, { recursive: true, force: true });
      if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
    }
  }
});
