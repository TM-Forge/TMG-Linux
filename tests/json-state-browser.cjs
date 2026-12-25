'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {handleRequest}=require('../server/router');
const {launchChromium}=require('../TME/tests/chromium.cjs');
test('JSON state migrates once, survives reloads and synchronizes windows without browser writes',async t=>{
  if(!process.env.TMG_CHROMIUM)return t.skip('Set TMG_CHROMIUM to a test browser.');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tmg-json-browser-')),oldHome=process.env.TMG_HOME;process.env.TMG_HOME=root;
  let failWrite=false;
  const server=http.createServer((req,res)=>{
    if(req.url.startsWith('/state-test.html')){res.setHeader('Content-Type','text/html');res.end('<!doctype html><script src="/legacy-storage-migration.js"></script><script src="/json-state.js"></script>');return;}
    if(req.url==='/api/state'&&req.method==='POST'&&failWrite){failWrite=false;res.writeHead(503,{'Content-Type':'application/json'});res.end('{"error":"Test state write failure"}');return;}
    handleRequest(req,res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
  let browser,first,second;
  try{
    browser=await launchChromium(process.env.TMG_CHROMIUM);first=await browser.page();
    await first.send('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.search==='?seed'){localStorage.setItem('tmg-recent-projects','[]');localStorage.setItem('tmg-window-seed','37');}Storage.prototype.setItem=function(){throw Error('Runtime browser writes are disabled');};`});
    await first.send('Page.navigate',{url:origin+'/state-test.html?seed'});await first.waitFor(`!!window.TmgJsonState`);await first.evaluate(`TmgJsonState.ready`);
    assert.equal(await first.evaluate(`TmgJsonState.getItem('tmg-window-seed')`),'37');assert.equal(await first.evaluate(`localStorage.length`),0);
    await first.evaluate(`TmgJsonState.setItem('tmg-window-seed','91');TmgJsonState.setItem('tmg-window-a','A');TmgJsonState.flush()`);
    second=await browser.page();await second.send('Page.addScriptToEvaluateOnNewDocument',{source:`Storage.prototype.setItem=function(){throw Error('Runtime browser writes are disabled');};`});
    await second.send('Page.navigate',{url:origin+'/state-test.html'});await second.waitFor(`!!window.TmgJsonState`);await second.evaluate(`TmgJsonState.ready`);
    assert.equal(await second.evaluate(`TmgJsonState.getItem('tmg-window-seed')`),'91');
    await Promise.all([first.evaluate(`TmgJsonState.setItem('tmg-window-a','new A');TmgJsonState.flush()`),second.evaluate(`TmgJsonState.setItem('tmg-window-b','B');TmgJsonState.flush()`)]);
    await first.evaluate(`TmgJsonState.refresh()`);assert.equal(await first.evaluate(`TmgJsonState.getItem('tmg-window-b')`),'B');
    failWrite=true;
    const failure=await first.evaluate(`(async()=>{TmgJsonState.setItem('tmg-window-seed','45');try{await TmgJsonState.flush();return '';}catch(error){return error.message;}})()`);
    assert.match(failure,/Test state write failure/);
    await first.evaluate(`TmgJsonState.refresh()`);assert.equal(await first.evaluate(`TmgJsonState.getItem('tmg-window-seed')`),'45','refresh cannot overwrite pending settings');
    await first.evaluate(`TmgJsonState.flush()`);
    await first.send('Page.navigate',{url:origin+'/state-test.html'});await first.waitFor(`!!window.TmgJsonState`);await first.evaluate(`TmgJsonState.ready`);
    assert.equal(await first.evaluate(`TmgJsonState.getItem('tmg-window-seed')`),'45');
    await first.evaluate(`TmgJsonState.removeItem('tmg-window-seed');TmgJsonState.flush()`);await second.evaluate(`TmgJsonState.refresh()`);assert.equal(await second.evaluate(`TmgJsonState.getItem('tmg-window-seed')`),null);
    assert.deepEqual([...first.errors,...second.errors],[]);
  }finally{try{await second?.close();await first?.close();await browser?.close();}finally{await new Promise(resolve=>server.close(resolve));}fs.rmSync(root,{recursive:true,force:true});if(oldHome===undefined)delete process.env.TMG_HOME;else process.env.TMG_HOME=oldHome;}
});
