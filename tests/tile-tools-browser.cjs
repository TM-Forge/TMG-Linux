'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const root = path.resolve(__dirname, '..');
const { handleRequest } = require('../server/router');
const { launchChromium } = require('../TME/tests/chromium.cjs');

test('Tile Map fits all cells; app picker, Tile Set dragging/resizing, save/reopen and PNG handoff work', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-tile-tools-'));
  const external = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-external-images-'));
  const previousHome = process.env.TMG_HOME; process.env.TMG_HOME = path.join(external, 'test-state');
  fs.mkdirSync(path.join(project,'TME/tme'),{recursive:true});
  const appSource = fs.readFileSync(path.join(root,'public/app.js'),'utf8');
  const docsSource = appSource.slice(appSource.indexOf('function initDocsView()'));
  const escapeSource = appSource.slice(appSource.indexOf('function escapeHtml(s)'),appSource.indexOf('function initDocsView()'));
  const server = http.createServer((req, res) => {
    if (req.url === '/test-studio.html') {
      res.setHeader('Content-Type','text/html');
      return res.end(`<!doctype html><link rel="stylesheet" href="/style.css"><div class="panel-header" style="height:36px"><div id="editor-tabs" class="editor-tabs"></div></div><div style="position:relative;height:calc(100vh - 36px)"><div id="editor-wrapper"></div><div id="editor-placeholder"></div><div id="line-numbers"></div><textarea id="code-editor"></textarea><div id="docs-view" class="docs-view"></div></div><script>function saveUIState(){};window.editor={currentFile:null};window.currentProjectPath=${JSON.stringify(project)};${escapeSource}${docsSource};initDocsView();</script>`);
    }
    handleRequest(req,res);
  });
  let browser, page;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function navigate(tool) {
    await page.send('Page.navigate', { url: origin + '/tool/' + tool + '/index.html?project=' + encodeURIComponent(project) });
    await page.waitFor(`(()=>{const c=document.querySelector('canvas');return c&&c.getContext('2d').getImageData(Math.floor(c.width/2),Math.floor(c.height/2),1,1).data[3]>0})()`);
    await page.evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    await checkHoverMenu();
  }
  async function checkHoverMenu() {
    assert.equal(await page.evaluate(`!/(?:…|[.]{3})/.test(document.getElementById('menu-file').textContent)`),true,'File menu labels have no ellipses');
    const point=await page.evaluate(`(()=>{const b=document.querySelector('.menu-trigger[data-menu="file"]'),r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    const before=await page.evaluate(`getComputedStyle(document.querySelector('.menu-trigger[data-menu="file"]')).backgroundColor`);
    await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
    await page.waitFor(`document.getElementById('menu-file').hidden===false`);
    assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('.menu-trigger[data-menu="file"]')).backgroundColor`),before,'hover does not change the menu background');
    await page.send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});
    await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
    assert.equal(await page.evaluate(`document.getElementById('menu-file').hidden`),false,'click does not toggle the hover menu');
    await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Shift',code:'ShiftLeft',modifiers:8,windowsVirtualKeyCode:16});
    assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('.menu-trigger[data-menu="file"]')).outlineStyle`),'none','Shift does not show a button focus border');
    await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Shift',code:'ShiftLeft',modifiers:0,windowsVirtualKeyCode:16});
    await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:500,y:400});
    await page.waitFor(`document.getElementById('menu-file').hidden===true`);
  }
  async function click(id) { await page.evaluate(`document.getElementById(${JSON.stringify(id)}).click()`); }
  async function picker(action, filename, folder) {
    await click(action);
    if (folder) { await page.waitFor(`document.querySelector('.open-path')?.disabled===false`); await page.evaluate(`document.querySelector('.open-path').value=${JSON.stringify(folder)};document.querySelector('[data-act="go"]').click()`); }
    await page.waitFor(`Array.from(document.querySelectorAll('.open-entry')).some(button => button.textContent.includes(${JSON.stringify(filename)}))`);
    assert.equal(await page.evaluate(`Array.from(document.querySelectorAll('#tmg-open-overlay input')).every(input=>!input.getAttribute('placeholder'))`),true,'picker fields have no placeholder text');
    await page.evaluate(`document.querySelector('.open-search').value='no-file-has-this-name';document.querySelector('.open-search').dispatchEvent(new Event('input'))`);
    assert.equal(await page.evaluate(`document.querySelector('.open-list').textContent`),'','search with no results stays empty');
    assert.ok(await page.evaluate(`(()=>{const row=document.querySelector('.open-search-row').getBoundingClientRect(),field=document.querySelector('.open-search').getBoundingClientRect();return field.left-row.left>=12&&row.bottom-field.bottom>=12})()`),'search field has comfortable spacing');
    await page.evaluate(`document.querySelector('.open-search').value='';document.querySelector('.open-search').dispatchEvent(new Event('input'))`);
    await page.evaluate(`Array.from(document.querySelectorAll('.open-entry')).find(button => button.textContent.includes(${JSON.stringify(filename)})).click();document.querySelector('[data-act="open"]').click()`);
    await page.waitFor(`!document.getElementById('tmg-open-overlay')`);
  }
  async function save(action, name) {
    await click(action); await page.waitFor(`!!document.getElementById('tmg-save-name')`);
    assert.equal(await page.evaluate(`document.getElementById('tmg-save-folder').value`),'.tmg-studio','save uses the same default folder as Pixel');
    await page.evaluate(`document.getElementById('tmg-save-name').value=${JSON.stringify(name)};document.querySelector('.tmg-savego').click()`);
    await page.waitFor(`!!document.querySelector('.tmg-save-status.ok')`);
    assert.ok(fs.existsSync(path.join(project,'.tmg-studio',name)),name+' saved to project');
    await page.evaluate(`document.querySelector('.tmg-save-x').click()`);
  }
  async function drag(x0,y0,x1,y1,modifiers=0) {
    await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:x0,y:y0});
    await page.send('Input.dispatchMouseEvent',{type:'mousePressed',x:x0,y:y0,button:'left',buttons:1,clickCount:1,modifiers});
    for (let step=1;step<=5;step++) await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:x0+(x1-x0)*step/5,y:y0+(y1-y0)*step/5,buttons:1,modifiers});
    await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:x1,y:y1,button:'left',buttons:0,clickCount:1,modifiers});
  }
  async function mapState() { await page.evaluate(`window.tmgFlushProjectState()`); return JSON.parse(fs.readFileSync(path.join(project,'.tilemap-session.json'),'utf8')).data.project; }
  async function paintedBounds(id) {
    return page.evaluate(`(()=>{const canvas=document.getElementById(${JSON.stringify(id)}),ctx=canvas.getContext('2d'),p=ctx.getImageData(0,0,canvas.width,canvas.height).data;let left=canvas.width,top=canvas.height,right=-1,bottom=-1;for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){if(p[(y*canvas.width+x)*4+3]){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}}const rect=canvas.getBoundingClientRect();return {left,top,right,bottom,width:canvas.width,height:canvas.height,x:rect.x,y:rect.y};})()`);
  }
  async function assertFullGrid() {
    const b = await paintedBounds('mapCanvas');
    assert.ok(b.left>0 && b.top>0 && b.right<b.width-1 && b.bottom<b.height-1,JSON.stringify(b));
    assert.ok(Math.abs((b.right-b.left)/(b.bottom-b.top)-4/3)<.04,'full 20×15 map aspect ratio: '+JSON.stringify(b));
    return b;
  }
  try {
    const opened = await fetch(origin+'/api/project/open',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path:project})});
    assert.ok((await opened.json()).opened);
    browser = await launchChromium(process.env.TMG_CHROMIUM); page = await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
    await navigate('map'); await assertFullGrid();
    const png = await page.evaluate(`(()=>{const c=document.createElement('canvas');c.width=32;c.height=16;const x=c.getContext('2d');x.fillStyle='#ff0000';x.fillRect(0,0,16,16);x.fillStyle='#00ff00';x.fillRect(16,0,16,16);return c.toDataURL('image/png').split(',')[1]})()`);
    fs.writeFileSync(path.join(project,'sheet.png'),Buffer.from(png,'base64'));
    await click('btnAddTileset'); await page.waitFor(`document.querySelectorAll('.open-entry').length>0`);
    assert.equal(await page.evaluate(`document.querySelector('[data-act="home"]')===null`),true);
    await page.evaluate(`document.querySelector('.open-path').value=${JSON.stringify(external)};document.querySelector('[data-act="go"]').click()`);
    await page.waitFor(`document.querySelector('.open-status').textContent.includes('inside the open project')`);
    await page.evaluate(`document.querySelector('[data-act="cancel"]').click()`);
    await picker('btnAddTileset','sheet.png'); await page.waitFor(`!!document.querySelector('[data-id="tileWidth"]')`);
    await page.evaluate(`document.querySelector('[data-id="tileWidth"]').value=16;document.querySelector('[data-id="tileHeight"]').value=16;document.querySelector('[data-act="ok"]').click()`);
    await page.waitFor(`document.querySelectorAll('.tile-palette-cell').length===2`);
    const b = await assertFullGrid();
    for (const [col,row] of [[0,0],[19,14]]) {
      const x=b.x+b.left+(col+.5)*(b.right-b.left)/20,y=b.y+b.top+(row+.5)*(b.bottom-b.top)/15;
      await drag(x,y,x,y);
    }
    assert.equal(await mapState().then(p=>p.maps[p.currentIndex].matrix[0][0]===1&&p.maps[p.currentIndex].matrix[14][19]===1),true,'first palette tile paints the first and last cells');
    await save('btnSaveMap','test.tilemap.json');
    const saved=JSON.parse(fs.readFileSync(path.join(project,'.tmg-studio/test.tilemap.json'),'utf8')); assert.equal(saved.tilesets.length,1);
    await page.send('Input.dispatchMouseEvent',{type:'mouseWheel',x:b.x+b.width/2,y:b.y+b.height/2,deltaX:0,deltaY:-200,modifiers:2});
    await click('btnFit'); await assertFullGrid();
    for (const [width,height] of [[720,520],[500,420]]) {
      await page.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      await page.evaluate(`new Promise(resolve=>setTimeout(resolve,80))`); await click('btnFit'); await assertFullGrid();
      assert.equal(await page.evaluate(`document.documentElement.scrollWidth<=innerWidth`),true);
    }
    await page.send('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
    await page.evaluate(`new Promise(resolve=>setTimeout(resolve,80))`); await click('btnFit');
    let capture=await page.send('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/tmg-tile-map.png',Buffer.from(capture.data,'base64'));
    await picker('btnOpenMap','test.tilemap.json','.tmg-studio');
    await page.waitFor(`document.querySelectorAll('.tile-palette-cell').length===2`);
    assert.equal((await mapState()).maps[0].matrix[14][19],1,'map saved data reopens');
    await navigate('tileset'); await click('newSheet'); await page.waitFor(`!!document.querySelector('[data-id="width"]')`);
    await page.evaluate(`for(const [id,value] of Object.entries({name:'atlas',width:128,height:128,tileWidth:16,tileHeight:16}))document.querySelector('[data-id="'+id+'"]').value=value;document.querySelector('[data-act="ok"]').click()`);
    await page.waitFor(`document.getElementById('sheetWidth').value==='128'`);
    const sprite=await page.evaluate(`(()=>{const c=document.createElement('canvas');c.width=c.height=16;const x=c.getContext('2d');x.fillStyle='#ff0000';x.fillRect(0,0,16,16);return c.toDataURL().split(',')[1]})()`);
    fs.writeFileSync(path.join(project,'sprite.png'),Buffer.from(sprite,'base64'));
    await picker('addImages','sprite.png'); await page.waitFor(`document.getElementById('itemWidth').value==='16'`);
    const position=await page.evaluate(`(()=>{const r=document.getElementById('sheetCanvas').getBoundingClientRect();const z=Math.min(8,(r.width-48)/128,(r.height-48)/128);return {x:r.x+(r.width-128*z)/2,y:r.y+(r.height-128*z)/2,z}})()`);
    await drag(position.x+8*position.z,position.y+8*position.z,position.x+40*position.z,position.y+24*position.z);
    assert.deepEqual(await page.evaluate(`[+document.getElementById('itemX').value,+document.getElementById('itemY').value]`),[32,16],'image drags with tile snapping');
    await drag(position.x+48*position.z,position.y+32*position.z,position.x+64*position.z,position.y+48*position.z);
    assert.deepEqual(await page.evaluate(`[+document.getElementById('itemWidth').value,+document.getElementById('itemHeight').value]`),[32,32],'orange corner resizes image');
    assert.equal(await page.evaluate(`!document.getElementById('emptyHint')&&!!document.getElementById('selectTool')&&!!document.getElementById('panTool')&&!!document.getElementById('snapGrid')&&document.querySelectorAll('#tools button').length===3`),true,'Select, Pan, Import and Snap are restored without the center hint');
    const beforePan=await paintedBounds('sheetCanvas');
    await click('panTool');
    await drag(position.x+64*position.z,position.y+64*position.z,position.x+64*position.z+10,position.y+64*position.z+12);
    const afterPan=await paintedBounds('sheetCanvas');
    assert.ok(Math.abs(afterPan.left-beforePan.left-10)<=1&&Math.abs(afterPan.top-beforePan.top-12)<=1,'Pan moves the canvas view');
    await click('selectTool');await click('fitSheet');
    const beforeShiftPan=await paintedBounds('sheetCanvas');
    await drag(position.x+64*position.z,position.y+64*position.z,position.x+64*position.z+10,position.y+64*position.z+12,8);
    const afterShiftPan=await paintedBounds('sheetCanvas');
    assert.ok(Math.abs(afterShiftPan.left-beforeShiftPan.left-10)<=1&&Math.abs(afterShiftPan.top-beforeShiftPan.top-12)<=1,'Shift-drag pans while Select is active');
    await click('fitSheet');
    await save('saveSheet','atlas.tileset.json');
    await save('exportSheet','atlas.png');
    const pixels=await page.evaluate(`(async()=>{const image=new Image();image.src='/api/files/raw?project='+encodeURIComponent(${JSON.stringify(project)})+'&path=.tmg-studio/atlas.png';await image.decode();const c=document.createElement('canvas');c.width=image.width;c.height=image.height;const x=c.getContext('2d');x.drawImage(image,0,0);return {width:image.width,height:image.height,red:Array.from(x.getImageData(40,24,1,1).data),empty:Array.from(x.getImageData(0,0,1,1).data)}})()`);
    assert.equal(pixels.width,128); assert.equal(pixels.height,128);
    // Brave's canvas fingerprint protection can vary RGB by 1–2 levels.
    assert.ok(pixels.red[0]>=252 && pixels.red[1]<=3 && pixels.red[2]<=3 && pixels.red[3]===255,JSON.stringify(pixels));
    assert.equal(pixels.empty[3],0,'PNG preserves transparent areas');
    await click('undo'); assert.equal(await page.evaluate(`document.getElementById('itemWidth').value`),'','undo clears selection');
    await picker('openSheet','atlas.tileset.json','.tmg-studio'); await page.waitFor(`document.querySelectorAll('#imageList button').length===1`);
    await page.evaluate(`document.querySelector('#imageList button').click()`);
    assert.deepEqual(await page.evaluate(`[+document.getElementById('itemX').value,+document.getElementById('itemY').value,+document.getElementById('itemWidth').value,+document.getElementById('itemHeight').value]`),[32,16,32,32],'Tile Set saved project reopens');
    capture=await page.send('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/tmg-tileset.png',Buffer.from(capture.data,'base64'));
    assert.equal(await page.evaluate(`document.getElementById('useInMap')===null`),true,'Use in Tile Map was removed');
    await navigate('map'); await picker('btnAddTileset','atlas.png','.tmg-studio');
    await page.waitFor(`!!document.querySelector('[data-id="tileWidth"]')`);
    await page.evaluate(`document.querySelector('[data-id="tileWidth"]').value=16;document.querySelector('[data-id="tileHeight"]').value=16;document.querySelector('[data-act="ok"]').click()`);
    await page.waitFor(`document.querySelectorAll('.tile-palette-cell').length===64`);
    assert.match(await page.evaluate(`document.querySelector('#tilesetDropdown button').textContent`),/atlas/,'Tile Map imports the exported PNG');
    // Exercise the app's tool menu navigation, including its live library handoff.
    await page.send('Page.navigate',{url:origin+'/test-studio.html'});
    await page.waitFor('typeof showDocs === "function"'); await page.evaluate("showDocs('tool-map')");
    await page.waitFor(`Array.from(document.querySelectorAll('#docs-view iframe')).some(f=>f.getBoundingClientRect().width>0&&f.contentDocument?.querySelector('#mapDropdown button'))`);
    await page.evaluate(`window.visibleTool=()=>Array.from(document.querySelectorAll('#docs-view iframe')).find(f=>f.getBoundingClientRect().width>0&&f.getBoundingClientRect().height>0);visibleTool().contentDocument.getElementById('btnCreateTileset').click()`);
    await page.waitFor(`visibleTool()?.contentDocument?.querySelector('#sheetPreset button')`);
    await page.evaluate(`const d=visibleTool().contentDocument;d.getElementById('sheetName').value='atlas-embedded';d.getElementById('applySheet').click()`);
    await page.evaluate(`visibleTool().contentWindow.tmgFlushProjectState()`);
    await page.evaluate(`showDocs('tool-map')`);
    await page.waitFor(`visibleTool()?.contentDocument?.querySelector('#tilesetDropdown button')`);
    assert.equal(JSON.parse(fs.readFileSync(path.join(project,'.tilemap-session.json'),'utf8')).data.project.maps[0].matrix[14][19],1,'painted map survives tool navigation');
    assert.equal(await page.evaluate(`['tilemap_project','tilemap_tilesets','tmg-tileset-workspace'].every(key=>localStorage.getItem(key)===null)`),true,'tool drafts are not stored in localStorage');
    assert.deepEqual(page.errors,[]);
    console.log('Passed full-grid rendering at 1280/720/500 px, painting both edges, custom file picker, map save/reopen, hover menus, search layout, button focus, drag/resize and Pan, PNG pixels, Tile Set save/reopen and palette handoff.');
  } finally {
    await page?.close(); await browser?.close(); await new Promise(resolve=>server.close(resolve)); fs.rmSync(project,{recursive:true,force:true}); fs.rmSync(external,{recursive:true,force:true}); if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME=previousHome;
  }
});
