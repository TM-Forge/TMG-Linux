'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { test } = require('node:test');
const root = path.resolve(__dirname, '..');
const { launchChromium } = require(path.join(root,'TME/tests/chromium.cjs'));
const api = require(path.join(root,'server/tme-api'));
const { renderMarkdownDocument } = require(path.join(root,'server/markdown-docs'));
const source = fs.readFileSync(path.join(root,'public/app.js'),'utf8');
const docs = source.slice(source.indexOf('function initDocsView()'));
const escape = source.slice(source.indexOf('function escapeHtml(s)'),source.indexOf('function initDocsView()'));
const counts = {};
const server = http.createServer(async (req,res) => {
  const pathname = new URL(req.url,'http://localhost').pathname;
  counts[pathname]=(counts[pathname]||0)+1;
  if(pathname==='/test.html') {
    res.setHeader('Content-Type','text/html');
    res.end(`<!doctype html><link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css">
      <div style="display:flex;height:calc(100vh - 36px)">
        <div style="position:relative;flex:1;min-width:0">
          <div class="panel-header" style="height:36px"><div id="editor-tabs" class="editor-tabs"></div></div>
          <div style="position:relative;height:calc(100% - 36px)">
            <div id="editor-wrapper"></div><div id="editor-placeholder"></div><div id="line-numbers"></div><textarea id="code-editor"></textarea><div id="docs-view" class="docs-view"></div>
          </div>
        </div>
        <div class="right-panel" style="width:420px;position:relative">
          <div class="panel-header right-panel-header" style="height:36px"><div class="right-panel-tabs" id="right-panel-tabs"><div class="right-tab active" data-right-tab="explorer">Explorer</div><div class="right-tab" data-right-tab="preview">Preview</div></div></div>
          <div class="right-panel-body" style="position:relative">
            <div id="explorer-tab-content" class="right-tab-content active"></div>
            <div id="preview-tab-content" class="right-tab-content"></div>
            <div id="docs-tab-content" class="right-tab-content"><div id="right-docs-view" class="docs-view right-docs-view"></div></div>
          </div>
        </div>
      </div>
      <div id="status-bar" class="status-bar" style="position:fixed;bottom:0;left:0;right:0;z-index:5"><span id="tool-pos" class="status-bar-item tool-status"></span><span id="tool-size" class="status-bar-item tool-status"></span><span id="tool-zoom" class="status-bar-item tool-status"></span><span id="tool-rot" class="status-bar-item tool-status"></span></div>
      <script>function saveUIState(){};window.editor={currentFile:null};window.currentProjectPath=null;${escape}${docs};initDocsView();</script>`);return;
  }
  if(pathname==='/api/tsl-api/items'||pathname==='/api/tme-api/items') {
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({items:pathname.includes('tsl-api')?api.getTslApiItems():api.getTmeApiItems()}));return;
  }
  if(pathname==='/docs/sound.json'){
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(renderMarkdownDocument(fs.readFileSync(path.join(root,'docs/SOUND_TOOL.md'),'utf8'),pathname)));
    return;
  }
  if(pathname==='/api/state'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({values:{},revision:{app:0}}));return;}
  if(pathname==='/api/project/current'){res.setHeader('Content-Type','application/json');res.end('{"project":null}');return;}
  const filename = path.join(root,pathname.startsWith('/tool/')?pathname.slice(1):'public'+pathname);
  if(!fs.existsSync(filename)||!fs.statSync(filename).isFile()){res.writeHead(404).end();return;}
  const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.ttf':'font/ttf'};
  res.setHeader('Content-Type',types[path.extname(filename)]||'application/octet-stream');
  // Force overlapping requests during the rapid-switch test.
  if(pathname==='/docs/tsl.json') await new Promise(resolve=>setTimeout(resolve,100));
  res.end(fs.readFileSync(filename));
});
test('docs reuse loaded pages below fixed toolbars and tools retain their state', async t => {
  if (!process.env.TMG_CHROMIUM) { t.skip('Set TMG_CHROMIUM to a Chromium executable (Node 22+).'); return; }
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await launchChromium(process.env.TMG_CHROMIUM);
  let page;
  try{
    page=await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride',{width:1200,height:850,deviceScaleFactor:1,mobile:false});
    await page.send('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/test.html`});
    await page.waitFor('typeof window.showDocs === "function"');
    await page.evaluate(`Promise.all([showDocs('tsl'),showDocs('tsl'),showDocs('tme')])`);
    assert.equal(counts['/docs/tsl.json'],1);assert.equal(counts['/docs/tme.json'],1);
    assert.equal(await page.evaluate(`document.querySelector('.docs-page:not([hidden])').dataset.docsType`),'tme');
    assert.equal(await page.evaluate(`document.querySelector('#right-panel-tabs #docs-tab-tme')!==null && document.querySelector('#docs-tab-tme .right-tab-close')!==null && document.querySelector('#editor-tabs #docs-tab-tme')===null && document.querySelector('#docs-tab-content').classList.contains('active') && !document.querySelector('#docs-view').classList.contains('active')`),true,'documentation tabs live in the right sidebar, not the editor tab strip');
    for(const type of ['tsl','tme','usage']) {
      await page.evaluate(`showDocs('${type}')`);
      const result=await page.evaluate(`(()=>{
        const pane=document.querySelector('.docs-page:not([hidden])'),bar=pane.querySelector('.docs-topic-bar'),body=pane.querySelector('.docs-page-body');
        window.savedPane=pane;window.savedBody=body;
        pane.querySelectorAll('.custom-dropdown-item')[1].click();
        body.scrollTop=300;
        window.savedScroll=body.scrollTop;window.savedTopic=pane.querySelector('.custom-dropdown-btn').textContent;
        return {barBottom:bar.getBoundingClientRect().bottom,bodyTop:body.getBoundingClientRect().top,overflow:getComputedStyle(pane.closest('.docs-view')).overflow,scroll:body.scrollTop};
      })()`);
      assert.ok(result.bodyTop>=result.barBottom);assert.equal(result.overflow,'hidden');assert.ok(result.scroll>0);
      await page.evaluate(`showDocs('api')`);await page.evaluate(`showDocs('${type}')`);
      assert.equal(await page.evaluate(`document.querySelector('.docs-page:not([hidden])')===savedPane && savedBody.scrollTop===savedScroll && savedPane.querySelector('.custom-dropdown-btn').textContent===savedTopic`),true,type+' kept DOM, topic and scroll');
    }
    assert.equal(counts['/usage-docs.html'],1);assert.equal(counts['/api/tsl-api/items'],1);assert.equal(counts['/api/tme-api/items'],1);
    await page.evaluate(`showDocs('api')`);
    await page.evaluate(`(()=>{const pane=document.querySelector('.docs-page:not([hidden])');pane.querySelector('[data-filter="tme"]').click();const search=pane.querySelector('#api-search');search.value='key';search.dispatchEvent(new Event('input'));})()`);
    assert.equal(await page.evaluate(`Array.from(document.querySelectorAll('.docs-page:not([hidden]) .api-entry:not([hidden])')).every(e=>e.dataset.section==='tme'&&e.dataset.search.includes('key'))`),true);
    await page.evaluate(`showDocs('usage')`);await page.evaluate(`showDocs('api')`);
    assert.deepEqual(await page.evaluate(`(()=>{const p=document.querySelector('.docs-page:not([hidden])');return [p.querySelector('#api-search').value,p.querySelector('.api-filter-btn.active').dataset.filter,p.querySelector('.docs-page-body').getBoundingClientRect().top>=p.querySelector('.docs-topic-bar').getBoundingClientRect().bottom]})()`),['key','tme',true]);
    await page.evaluate(`showDocs('tsl')`);await page.evaluate(`document.querySelector('#docs-tab-tsl .right-tab-close').click();showDocs('tsl')`);
    assert.equal(counts['/docs/tsl.json'],1);
    for (const type of ['sound']) {
      await page.evaluate(`showDocs('${type}')`);
      const info = await page.evaluate(`(()=>{const pane=document.querySelector('.docs-page:not([hidden])');const body=pane.querySelector('.docs-page-body');return {type:pane.dataset.docsType,h2:Array.from(pane.querySelectorAll('.docs-page-body h2')).map(h=>h.textContent),table:!!body.querySelector('table'),code:!!body.querySelector('.code-block'),text:body.textContent.slice(0,300)};})()`);
      assert.equal(info.type, type);
      assert.ok(info.h2.length > 0, type + ' docs render headings for topic dropdown');
      assert.equal(info.table || info.code, true, type + ' docs render markdown blocks');
      if (type === 'sound') assert.match(info.text, /Sound Tool/);
    }
    assert.equal(counts['/docs/sound.json'], 1, 'Sound Tool docs fetch once and cache');
    console.log('Docs: one fetch per page, concurrent loads, scroll/topic/search/filter retention and toolbar layout passed.');
    await page.evaluate(`showDocs('tool-pixel')`);
    await page.waitFor(`document.querySelector('[data-docs-type="tool-pixel"] iframe')?.contentDocument?.querySelector('#topbar')`);
    await page.evaluate(`window.pixelWindow=document.querySelector('[data-docs-type="tool-pixel"] iframe').contentWindow;pixelWindow.cacheMarker=123;document.getElementById('tool-size').textContent='32 × 32';document.getElementById('tool-zoom').textContent='400%';document.getElementById('tool-rot').textContent='90°'`);
    assert.equal(await page.evaluate(`getComputedStyle(document.getElementById('tool-size')).display !== 'none' && document.body.classList.contains('pixel-tool-active')`), true, 'pixel tool status shows while Pixel Tool is open');
    assert.notEqual(await page.evaluate(`getComputedStyle(document.querySelector('[data-docs-type="tool-pixel"] iframe')).backgroundColor`), 'rgb(255, 255, 255)', 'tool frame has no white background flash');
    assert.equal(await page.evaluate(`getComputedStyle(pixelWindow.document.documentElement).backgroundColor`), 'rgb(30, 30, 30)', 'tool document paints dark before stylesheet');
    assert.equal(await page.evaluate(`pixelWindow.document.getElementById('display-canvas').getContext('2d').getContextAttributes().willReadFrequently`), true, 'pixel canvases use CPU 2D raster (renders in TMA)');
    await page.evaluate(`showDocs('tool-map')`);
    await page.waitFor(`document.querySelector('[data-docs-type="tool-map"] iframe')?.contentDocument?.querySelector('.tm-dropdown-trigger')`);
    assert.equal(await page.evaluate(`getComputedStyle(document.getElementById('tool-size')).display === 'none' && !document.body.classList.contains('pixel-tool-active')`), true, 'pixel tool status hides after switching tools');
    assert.notEqual(await page.evaluate(`getComputedStyle(document.querySelector('[data-docs-type="tool-map"] iframe')).backgroundColor`), 'rgb(255, 255, 255)', 'tool frame stays dark while loading');
    const styles=await page.evaluate(`(()=>{
      const frame=document.querySelector('[data-docs-type="tool-map"] iframe');window.mapWindow=frame.contentWindow;const d=frame.contentDocument,w=mapWindow;
      const p=pixelWindow.document;
      return {mapAccent:w.getComputedStyle(d.documentElement).getPropertyValue('--tm-orange').trim(),pixelAccent:pixelWindow.getComputedStyle(p.documentElement).getPropertyValue('--accent').trim(),mapPanel:w.getComputedStyle(d.querySelector('.tm-panel')).backgroundColor,pixelPanel:pixelWindow.getComputedStyle(p.querySelector('#panel')).backgroundColor,mapFont:w.getComputedStyle(d.querySelector('.tilemap-editor')).fontFamily,pixelFont:pixelWindow.getComputedStyle(p.body).fontFamily,topbar:d.querySelector('.tm-topbar').getBoundingClientRect().height};
    })()`);
    assert.equal(styles.mapAccent,styles.pixelAccent);assert.equal(styles.mapPanel,styles.pixelPanel);assert.equal(styles.mapFont,styles.pixelFont);assert.equal(styles.topbar,40);
    await page.evaluate(`mapWindow.document.querySelector('#mapDropdown button').click()`);
    assert.equal(await page.evaluate(`(()=>{const d=mapWindow.document,l=d.querySelector('.tm-dropdown-list'),r=l.getBoundingClientRect();return mapWindow.getComputedStyle(l).position==='fixed'&&r.bottom<=mapWindow.innerHeight&&d.elementFromPoint(r.left+10,r.top+10)?.closest('.tm-dropdown-list')===l})()`),true);
    await page.evaluate(`mapWindow.document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));mapWindow.document.querySelector('#btnNewMap').click()`);
    await page.waitFor(`mapWindow.document.querySelector('.tm-modal [data-id="name"]')`);
    await page.evaluate(`mapWindow.document.querySelector('[data-id="name"]').value='Cache Test';mapWindow.document.querySelector('[data-act="ok"]').click()`);
    await page.waitFor(`mapWindow.document.getElementById('fieldName').value==='Cache Test'`);
    await page.evaluate(`mapWindow.document.getElementById('fieldName').value='Unsaved selection';showDocs('tool-pixel')`);
    assert.equal(await page.evaluate(`document.querySelector('[data-docs-type="tool-pixel"] iframe').contentWindow===pixelWindow && pixelWindow.cacheMarker===123`),true);
    await page.evaluate(`showDocs('tool-map')`);
    assert.equal(await page.evaluate(`document.querySelector('[data-docs-type="tool-map"] iframe').contentWindow===mapWindow && mapWindow.document.getElementById('fieldName').value==='Unsaved selection'`),true);
    await page.evaluate(`showDocs('tool-pixel')`);
    assert.equal(await page.evaluate(`getComputedStyle(document.getElementById('tool-size')).display !== 'none'`), true, 'pixel tool status returns with Pixel Tool');
    await page.evaluate(`showDocs('tsl')`);
    assert.equal(await page.evaluate(`document.querySelector('#docs-tab-tsl.right-tab.active')!==null && document.querySelector('#docs-tab-content.active #right-docs-view .docs-page:not([hidden])')?.dataset.docsType==='tsl'`),true,'docs open in the right sidebar beside the open tool');
    assert.equal(await page.evaluate(`getComputedStyle(document.getElementById('tool-size')).display !== 'none' && document.body.classList.contains('pixel-tool-active')`), true, 'pixel tool stays open in the editor while docs are shown in the sidebar');
    assert.equal(await page.evaluate(`document.querySelector('[data-docs-type="tool-pixel"] iframe').contentWindow===pixelWindow && pixelWindow.cacheMarker===123`),true);
    await page.evaluate(`showDocs('tool-map')`);
    assert.equal(counts['/tool/map/index.html'],1);assert.equal(counts['/tool/pixel/index.html'],1);
    console.log('Tools: iframe reuse, Tile Map theme parity with Pixel, dropdown placement and map creation passed.');
    await page.evaluate(`onAllTabsClosed()`);
    assert.equal(await page.evaluate(`document.querySelectorAll('.docs-page').length`),0);
    assert.equal(await page.evaluate(`getComputedStyle(document.getElementById('tool-size')).display === 'none' && !document.body.classList.contains('pixel-tool-active')`), true, 'pixel tool status hides when all tabs close');
    await page.evaluate(`showDocs('tsl')`);assert.equal(counts['/docs/tsl.json'],1);
    assert.deepEqual(page.errors,[]);
    console.log('Project cleanup and cached data reuse after resetting tabs passed.');
    // Rejected requests must be retryable instead of becoming a cached error.
    await page.send('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/test.html`});
    await page.waitFor('typeof window.showDocs === "function"');
    await page.evaluate(`(() => {const original=fetch;let fail=true;window.fetch=(url,...args)=>{
      if(url==='/docs/tme.json'&&fail){fail=false;return Promise.resolve(new Response('temporary failure',{status:503}));}
      return original(url,...args);
    };})()`);
    await page.evaluate(`showDocs('tme')`);
    assert.ok(await page.evaluate(`Boolean(document.querySelector('.docs-load-error'))`));
    await page.evaluate(`showDocs('tme')`);
    assert.equal(await page.evaluate(`Boolean(document.querySelector('.docs-load-error'))`),false);
    // A pending old project load must never replace the new visible page.
    await page.evaluate(`(async()=>{const pending=showDocs('tsl');onAllTabsClosed();await showDocs('usage');await pending;})()`);
    assert.equal(await page.evaluate(`document.querySelector('.docs-page:not([hidden])').dataset.docsType`),'usage');
    assert.equal(await page.evaluate(`document.querySelectorAll('.docs-page').length`),1);
    assert.deepEqual(page.errors,[]);
    console.log('Retry after failure and project-switch race passed.');
  }finally{await page?.close();await browser.close();await new Promise(resolve=>server.close(resolve));}
});
