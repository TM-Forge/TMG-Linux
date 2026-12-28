'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {handleRequest}=require('../server/router');
const {launchChromium}=require('../TME/tests/chromium.cjs');

test('Explorer creation survives collapse, repeated actions and delayed folder loads; root creation uses the current selection',async t=>{
  if(!process.env.TMG_CHROMIUM)return t.skip('Set TMG_CHROMIUM to a test browser.');
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'tmg-explorer-ui-')),project=path.join(base,'game');
  for(const folder of ['TME/tme','art/nested','slow','assets/nested/deeper','dist/nested/deeper'])fs.mkdirSync(path.join(project,folder),{recursive:true});
  fs.writeFileSync(path.join(project,'game.tsl'),'fps(60)');
  fs.writeFileSync(path.join(project,'slow/existing.png'),Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
  for(const name of ['game.tsl','index.html','style.css'])fs.writeFileSync(path.join(project,'assets',name),name);
  fs.writeFileSync(path.join(project,'assets/nested/deeper/leaf.png'),Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
  const previousHome=process.env.TMG_HOME;process.env.TMG_HOME=path.join(base,'state');
  let delaySlow=false, delayCreate=false, uploads=0;
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname==='/api/files/upload')uploads++;
    if(delaySlow&&url.pathname==='/api/files/list'&&url.searchParams.get('path')==='slow')setTimeout(()=>handleRequest(req,res),300);
    else if(delayCreate&&req.method==='POST'&&url.pathname==='/api/files/create')setTimeout(()=>handleRequest(req,res),300);
    else handleRequest(req,res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser,page;
  try{
    browser=await launchChromium(process.env.TMG_CHROMIUM);page=await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride',{width:1280,height:850,deviceScaleFactor:1,mobile:false});
    await page.send('Emulation.setTouchEmulationEnabled',{enabled:false});
    await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`localStorage.setItem('tmg-current-project',${JSON.stringify(project)});`});
    await page.send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'});
    await page.waitFor(`document.querySelector('.explorer-item[data-path="art"]') && !document.getElementById('creating-overlay')`);
    async function click(selector){
      const point=await page.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      await page.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
      await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
    }
    const art='.explorer-item[data-path="art"] > .explorer-item-row > .explorer-item-expand';
    const field='.explorer-inline-input-field';
    async function expectInput(parent){
      await page.waitFor(`(()=>{const i=document.querySelector(${JSON.stringify(field)});return i && i===document.activeElement && i.getBoundingClientRect().height>0 && (i.closest('.explorer-item')?.dataset.path||'')===${JSON.stringify(parent)}})()`);
      assert.equal(await page.evaluate(`document.querySelectorAll('.explorer-inline-input').length`),1);
    }
    async function create(name,filename){
      await page.send('Input.insertText',{text:name});
      await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
      await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
      await page.waitFor(`document.querySelector('.explorer-item[data-path=${JSON.stringify(filename)}]') && !document.querySelector('.explorer-inline-input')`);
      assert.ok(fs.existsSync(path.join(project,filename)),filename+' was created on disk');
    }
    await click(art);await page.waitFor(`document.querySelector('.explorer-item[data-path="art"]').dataset.loaded==='1'`);
    await click('#explorer-new-file');await expectInput('art');
    await click(art); // Empty creation cancels, then the folder collapses.
    assert.equal(await page.evaluate(`document.querySelector('.explorer-item[data-path="art"]').classList.contains('expanded')`),false);
    await click('#explorer-new-file');await expectInput('art');
    await click(field);await page.send('Input.insertText',{text:'draft.tsl'});
    assert.equal(await page.evaluate(`document.activeElement.value`),'draft.tsl','clicking the field keeps focus');
    await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    assert.equal(fs.existsSync(path.join(project,'art/draft.tsl')),false);
    for(let n=0;n<3;n++){
      await click('#explorer-new-file');await expectInput('art');
      await click('#explorer-new-folder');await expectInput('art');
      await click(art);await click('#explorer-new-folder');await expectInput('art');
      await create('folder'+n,'art/folder'+n);
    }
    await click('#explorer-new-file');await expectInput('art');await create('new.tsl','art/new.tsl');
    // A previous create request must not remove the next draft or re-expand
    // a folder which the user collapsed while that request was in flight.
    delayCreate=true;
    await click('#explorer-new-file');await expectInput('art');
    await page.send('Input.insertText',{text:'pending.tsl'});
    await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await click('#explorer-new-folder');await expectInput('art');
    await page.send('Input.insertText',{text:'next-folder'});
    await page.waitFor(`document.querySelector('.explorer-item[data-path="art/pending.tsl"]')`);
    assert.equal(await page.evaluate(`document.activeElement.value`),'next-folder');
    await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await click('#explorer-new-file');await expectInput('art');
    await page.send('Input.insertText',{text:'collapsed.tsl'});
    await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await click(art);
    await page.waitFor(`document.querySelector('.explorer-item[data-path="art/collapsed.tsl"]')`);
    assert.equal(await page.evaluate(`document.querySelector('.explorer-item[data-path="art"]').classList.contains('expanded')`),false);
    await click('#explorer-new-folder');await expectInput('art');await create('after-pending','art/after-pending');
    delayCreate=false;
    // Background returns the creation target to the project root.
    await page.evaluate(`document.getElementById('explorer-content').click()`);
    await click('#explorer-new-folder');await expectInput('');await create('root-folder','root-folder');
    assert.equal(fs.existsSync(path.join(project,'art/root-folder')),false);
    // A root-level file must not inherit an old folder selection.
    await click(art);
    await click('.explorer-item[data-path="game.tsl"] > .explorer-item-row > .explorer-item-icon');
    await click('#explorer-new-file');await expectInput('');await create('root.tsl','root.tsl');
    delaySlow=true;
    await click('.explorer-item[data-path="slow"] > .explorer-item-row > .explorer-item-expand');
    await click('#explorer-new-file');await expectInput('slow');
    await page.send('Input.insertText',{text:'delayed.tsl'});
    await page.waitFor(`document.querySelector('.explorer-item[data-path="slow"]').dataset.loaded==='1'`);
    assert.equal(await page.evaluate(`document.activeElement.value`),'delayed.tsl','loading does not steal the draft');
    await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await page.waitFor(`document.querySelector('.explorer-item[data-path="slow/delayed.tsl"]')`);
    assert.equal(await page.evaluate(`document.querySelector('.explorer-item[data-path="dist"]')===null`),true,'generated dist folder is hidden from Explorer');
    await click('.explorer-item[data-path="assets"] > .explorer-item-row > .explorer-item-expand');
    await page.waitFor(`document.querySelector('.explorer-item[data-path="assets/game.tsl"]')`);
    await click('.explorer-item[data-path="assets/nested"] > .explorer-item-row > .explorer-item-expand');
    await page.waitFor(`document.querySelector('.explorer-item[data-path="assets/nested/deeper"]')`);
    await click('.explorer-item[data-path="assets/nested/deeper"] > .explorer-item-row > .explorer-item-expand');
    await page.waitFor(`document.querySelector('.explorer-item[data-path="assets/nested/deeper/leaf.png"]')`);
    // Re-select dist, open a new field, and inspect the exact layout in the screenshot.
    await page.evaluate(`document.querySelector('.explorer-item[data-path="assets"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));document.body.click()`);
    await click('#explorer-new-folder');await expectInput('assets');
    const alignment=await page.evaluate(`(()=>{
      const draft=document.querySelector('.explorer-inline-input');
      const file=document.querySelector('.explorer-item[data-path="assets/game.tsl"] > .explorer-item-row');
      return {draftIcon:draft.querySelector('.explorer-item-icon').getBoundingClientRect().x,fileIcon:file.querySelector('.explorer-item-icon').getBoundingClientRect().x,
        draftRail:draft.getBoundingClientRect().x+parseFloat(getComputedStyle(draft,'::after').left),fileRail:file.getBoundingClientRect().x+parseFloat(getComputedStyle(file,'::after').left)};
    })()`);
    assert.ok(Math.abs(alignment.draftIcon-alignment.fileIcon)<1,'creation and file icons align');
    assert.ok(Math.abs(alignment.draftRail-alignment.fileRail)<1,'creation and file rails align');
    const bounds=await page.evaluate(`(()=>{
      const content=document.getElementById('explorer-content'), panel=content.getBoundingClientRect();
      const rows=Array.from(content.querySelectorAll('.explorer-item-row')).filter(e=>e.getBoundingClientRect().height);
      return {left:panel.left,right:panel.left+content.clientWidth,rows:rows.map(e=>({left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right})),clip:{x:panel.x,y:panel.y,width:panel.width,height:Math.min(panel.height,500),scale:1}};
    })()`);
    for(const row of bounds.rows){assert.ok(Math.abs(row.left-bounds.left)<1,'hover starts at the panel edge');assert.ok(Math.abs(row.right-bounds.right)<1,'hover fills the panel width');}
    const hover=await page.evaluate(`(()=>{const r=document.querySelector('.explorer-item[data-path="assets/nested/deeper/leaf.png"] > .explorer-item-row').getBoundingClientRect();return {x:r.x+2,y:r.y+r.height/2}})()`);
    await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',...hover});
    assert.equal(await page.evaluate(`document.querySelector('.explorer-item[data-path="assets/nested/deeper/leaf.png"] > .explorer-item-row').matches(':hover')`),true,'nested rows hover even in the left gutter');
    const screenshot=await page.send('Page.captureScreenshot',{format:'png',clip:bounds.clip});fs.writeFileSync('/tmp/tmg-explorer-guides.png',Buffer.from(screenshot.data,'base64'));
    await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await click('.explorer-item[data-path="assets/game.tsl"] > .explorer-item-row > .explorer-item-name');
    await page.waitFor(`document.querySelector('.explorer-inline-input-field')?.value==='game.tsl'`);
    await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    assert.equal(await page.evaluate(`document.querySelector('.explorer-item[data-path="assets/game.tsl"] > .explorer-item-row > .explorer-item-name').textContent`),'game.tsl');
    async function checkFileDrop(selector) {
      const result=await page.evaluate(`(()=>{
        const target=document.querySelector(${JSON.stringify(selector)}),transfer=new DataTransfer();
        transfer.items.add(new File(['external file content'],'dropped.txt',{type:'text/plain'}));
        const canceled=['dragenter','dragover','drop'].map(type=>!target.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:transfer})));
        const text=new DataTransfer();text.setData('text/plain','internal drag');
        let internalSeen=false;target.addEventListener('drop',()=>{internalSeen=true;},{once:true});
        target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:text}));
        return {canceled,internalSeen,highlight:!!document.querySelector('.drag-over,.drag-over-root')};
      })()`);
      assert.deepEqual(result.canceled,[true,true,true],'external file drag/drop is canceled');
      assert.equal(result.internalSeen,true,'internal dragging remains available');assert.equal(result.highlight,false);
    }
    await checkFileDrop('.explorer-item[data-path="art"]');
    await checkFileDrop('#explorer-content');
    await checkFileDrop('#editor-tabs');
    await checkFileDrop('#code-editor');
    for(const tool of ['pixel','map','tileset']){
      await page.send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/tool/'+tool+'/index.html'});
      await page.waitFor(`typeof window.TmgOpenDialog==='object' && !!document.querySelector('canvas')`);
      await checkFileDrop('canvas');
      await checkFileDrop('body');
    }
    assert.equal(uploads,0,'no drop sends an upload request');
    assert.equal(fs.existsSync(path.join(project,'art/dropped.txt')),false);
    assert.equal(fs.existsSync(path.join(project,'dropped.txt')),false);
    assert.deepEqual(page.errors,[]);
  }finally{
    try{await page?.close();await browser?.close();}finally{await new Promise(resolve=>server.close(resolve));}
    fs.rmSync(base,{recursive:true,force:true});if(previousHome===undefined)delete process.env.TMG_HOME;else process.env.TMG_HOME=previousHome;
  }
});
