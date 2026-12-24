'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {handleRequest}=require('../server/router');
const {launchChromium}=require('../TME/tests/chromium.cjs');

test('tool drafts migrate to disk, restore across reloads, stay inside each project and flush before Close Project',async t=>{
  if(!process.env.TMG_CHROMIUM)return t.skip('Set TMG_CHROMIUM to a test browser.');
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'tmg-tool-state-')),first=path.join(base,'first'),second=path.join(base,'second');
  for(const root of [first,second]){fs.mkdirSync(path.join(root,'TME/tme'),{recursive:true});fs.writeFileSync(path.join(root,'game.tsl'),'fps(60)');}
  const previousHome=process.env.TMG_HOME;process.env.TMG_HOME=path.join(base,'state');
  let writes=0, failWrite=false;
  const server=http.createServer((req,res)=>{if(req.url==='/api/files/write'){writes++;if(failWrite){failWrite=false;res.writeHead(507,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'Test disk write failure'}));return;}setTimeout(()=>handleRequest(req,res),40);}else handleRequest(req,res);});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  async function api(url,body){const response=await fetch(origin+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});assert.ok(response.ok,url);return response.json();}
  const legacyMap={version:2,currentIndex:0,maps:[{name:'legacy-map',columns:2,rows:2,tileWidth:16,tileHeight:16,tilesetName:null,matrix:[[1,0],[0,2]]}]};
  const legacySheet={format:'tmg-tileset',version:1,name:'legacy-sheet',width:128,height:128,tileWidth:16,tileHeight:16,items:[]};
  let browser,page;
  function draft(root,name){return JSON.parse(fs.readFileSync(path.join(root,name),'utf8')).data;}
  async function navigate(tool){await page.send('Page.navigate',{url:origin+'/tool/'+tool+'/index.html'});await page.waitFor(`typeof window.tmgFlushProjectState==='function' && !!document.querySelector('canvas') && document.querySelector('canvas').width>300`);}
  try{
    await api('/api/project/open',{path:first});
    browser=await launchChromium(process.env.TMG_CHROMIUM);page=await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride',{width:1280,height:850,deviceScaleFactor:1,mobile:false});
    await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`if(!sessionStorage.getItem('seeded')){localStorage.setItem('tilemap_project',${JSON.stringify(JSON.stringify(legacyMap))});localStorage.setItem('tilemap_tilesets','[]');localStorage.setItem('tmg-tileset-workspace',${JSON.stringify(JSON.stringify(legacySheet))});sessionStorage.setItem('seeded','1');}`});
    await navigate('map');await page.waitFor(`document.getElementById('fieldName').value==='legacy-map'`);await page.evaluate(`tmgFlushProjectState()`);
    assert.equal(draft(first,'.tilemap-session.json').project.maps[0].matrix[1][1],2,'legacy map cells survive migration');
    assert.equal(await page.evaluate(`localStorage.getItem('tilemap_project')===null&&localStorage.getItem('tilemap_tilesets')===null`),true);
    await page.evaluate(`document.getElementById('fieldName').value='first-map';document.getElementById('btnApplySettings').click();tmgFlushProjectState()`);
    await navigate('map');await page.waitFor(`document.getElementById('fieldName').value==='first-map'`);
    await navigate('tileset');await page.waitFor(`document.getElementById('sheetName').value==='legacy-sheet'`);await page.evaluate(`tmgFlushProjectState()`);
    assert.equal(await page.evaluate(`localStorage.getItem('tmg-tileset-workspace')`),null);
    await page.evaluate(`document.getElementById('sheetName').value='first-sheet';document.getElementById('applySheet').click();tmgFlushProjectState()`);
    await navigate('tileset');await page.waitFor(`document.getElementById('sheetName').value==='first-sheet'`);
    await page.evaluate(`window.TmgJsonState.setItem('tmg-tileset-workspace',JSON.stringify({...{"format":"tmg-tileset","version":1,"name":"old-browser-copy","width":128,"height":128,"tileWidth":16,"tileHeight":16,"items":[]}}))`);
    await page.evaluate(`window.TmgJsonState.flush()`);
    await navigate('tileset');await page.waitFor(`document.getElementById('sheetName').value==='first-sheet'`);await page.evaluate(`tmgFlushProjectState()`);
    assert.equal(draft(first,'.tileset-session.json').legacyBrowserDraft.sheet.name,'old-browser-copy','a conflicting browser draft is preserved alongside the project draft');
    assert.equal(await page.evaluate(`localStorage.getItem('tmg-tileset-workspace')`),null);
    failWrite=true;
    const failure=await page.evaluate(`(async()=>{document.getElementById('sheetName').value='retry-sheet';document.getElementById('applySheet').click();try{await tmgFlushProjectState();return '';}catch(error){return error.message;}})()`);
    assert.match(failure,/Test disk write failure/);
    assert.equal(draft(first,'.tileset-session.json').sheet.name,'first-sheet','failed writes preserve the previous draft');
    assert.match(await page.evaluate(`document.getElementById('sheetStatus').textContent`),/Draft save failed/);
    await page.evaluate(`tmgFlushProjectState()`);assert.equal(draft(first,'.tileset-session.json').sheet.name,'retry-sheet','failed writes can be retried');
    await page.evaluate(`document.getElementById('sheetName').value='first-sheet';document.getElementById('applySheet').click();tmgFlushProjectState()`);
    await api('/api/project/open',{path:second});await navigate('map');await page.waitFor(`document.getElementById('fieldName').value==='grassland'`);await page.evaluate(`tmgFlushProjectState()`);
    assert.equal(draft(second,'.tilemap-session.json').tilesets.length,0,'palette is project scoped');
    await navigate('tileset');await page.waitFor(`document.getElementById('sheetName').value==='tileset'`);
    await page.evaluate(`document.getElementById('sheetName').value='second-sheet';document.getElementById('applySheet').click();tmgFlushProjectState()`);
    assert.equal(draft(first,'.tileset-session.json').sheet.name,'first-sheet');assert.equal(draft(second,'.tileset-session.json').sheet.name,'second-sheet');
    await api('/api/project/open',{path:first});await navigate('tileset');await page.waitFor(`document.getElementById('sheetName').value==='first-sheet'`);
    await page.evaluate(`localStorage.setItem('tmg-current-project',${JSON.stringify(first)})`);await page.send('Page.navigate',{url:origin+'/'});
    await page.waitFor(`window.currentProjectPath===${JSON.stringify(first)}&&!document.getElementById('creating-overlay')`);
    await page.evaluate(`showDocs('tool-tileset')`);
    await page.waitFor(`document.querySelector('[data-docs-type="tool-tileset"] iframe')?.contentDocument?.getElementById('sheetName')?.value==='first-sheet'`);
    await page.evaluate(`(()=>{const w=document.querySelector('[data-docs-type="tool-tileset"] iframe').contentWindow;w.document.getElementById('sheetName').value='closed-immediately';w.document.getElementById('applySheet').click();return closeProject();})()`);
    assert.equal(draft(first,'.tileset-session.json').sheet.name,'closed-immediately','closing waits for the draft write');
    await page.waitFor(`window.currentProjectPath===null`);
    await api('/api/project/close',{});
    await navigate('tileset');await page.waitFor(`document.getElementById('sheetName').value==='tileset'`);
    const count=writes;
    await page.evaluate(`document.getElementById('sheetName').value='no-project';document.getElementById('applySheet').click();tmgFlushProjectState()`);
    assert.equal(writes,count,'no project means no draft writes');
    await page.evaluate(`document.getElementById('saveSheet').click()`);await page.waitFor(`document.querySelector('.tm-modal-overlay')`);
    assert.equal(await page.evaluate(`document.getElementById('tmg-save-overlay')===null`),true,'Save without a project does not offer a browser-storage fallback');
    assert.deepEqual(page.errors,[]);
  }finally{
    try{await page?.close();await browser?.close();}finally{await new Promise(resolve=>server.close(resolve));}
    fs.rmSync(base,{recursive:true,force:true});if(previousHome===undefined)delete process.env.TMG_HOME;else process.env.TMG_HOME=previousHome;
  }
});
