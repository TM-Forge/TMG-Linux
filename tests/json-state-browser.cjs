'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {handleRequest}=require('../server/router');
const {launchChromium}=require('../TME/tests/chromium.cjs');
test('JSON state migrates once, survives reloads, synchronizes windows and completes a mocked Spotify callback without browser writes',async t=>{
  if(!process.env.TMG_CHROMIUM)return t.skip('Set TMG_CHROMIUM to a test browser.');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tmg-json-browser-')),oldHome=process.env.TMG_HOME;process.env.TMG_HOME=root;
  let failWrite=false;
  const server=http.createServer((req,res)=>{
    if(req.url.startsWith('/state-test.html')){res.setHeader('Content-Type','text/html');res.end('<!doctype html><script src="/legacy-storage-migration.js"></script><script src="/json-state.js"></script>');return;}
    if(req.url==='/api/state'&&req.method==='POST'&&failWrite){failWrite=false;res.writeHead(503,{'Content-Type':'application/json'});res.end('{"error":"Test state write failure"}');return;}
    handleRequest(req,res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
  let browser,first,second,callback;
  try{
    browser=await launchChromium(process.env.TMG_CHROMIUM);first=await browser.page();
    await first.send('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.search==='?seed'){localStorage.setItem('tmg-recent-projects','[]');localStorage.setItem('tmg-spotify-volume','37');localStorage.setItem('_spharmony_device_id','fixture-device');}Storage.prototype.setItem=function(){throw Error('Runtime browser writes are disabled');};`});
    await first.send('Page.navigate',{url:origin+'/state-test.html?seed'});await first.waitFor(`!!window.TmgJsonState`);await first.evaluate(`TmgJsonState.ready`);
    assert.equal(await first.evaluate(`TmgJsonState.getItem('tmg-spotify-volume')`),'37');assert.equal(await first.evaluate(`localStorage.length`),0);
    await first.evaluate(`TmgJsonState.setItem('tmg-spotify-volume','91');TmgJsonState.setItem('tmg-window-a','A');TmgJsonState.flush()`);
    second=await browser.page();await second.send('Page.addScriptToEvaluateOnNewDocument',{source:`Storage.prototype.setItem=function(){throw Error('Runtime browser writes are disabled');};`});
    await second.send('Page.navigate',{url:origin+'/state-test.html'});await second.waitFor(`!!window.TmgJsonState`);await second.evaluate(`TmgJsonState.ready`);
    assert.equal(await second.evaluate(`TmgJsonState.getItem('tmg-spotify-volume')`),'91');
    await Promise.all([first.evaluate(`TmgJsonState.setItem('tmg-window-a','new A');TmgJsonState.flush()`),second.evaluate(`TmgJsonState.setItem('tmg-window-b','B');TmgJsonState.flush()`)]);
    await first.evaluate(`TmgJsonState.refresh()`);assert.equal(await first.evaluate(`TmgJsonState.getItem('tmg-window-b')`),'B');
    failWrite=true;
    const failure=await first.evaluate(`(async()=>{TmgJsonState.setItem('tmg-spotify-volume','45');try{await TmgJsonState.flush();return '';}catch(error){return error.message;}})()`);
    assert.match(failure,/Test state write failure/);
    await first.evaluate(`TmgJsonState.refresh()`);assert.equal(await first.evaluate(`TmgJsonState.getItem('tmg-spotify-volume')`),'45','refresh cannot overwrite pending settings');
    await first.evaluate(`TmgJsonState.flush()`);
    await first.send('Page.navigate',{url:origin+'/state-test.html'});await first.waitFor(`!!window.TmgJsonState`);await first.evaluate(`TmgJsonState.ready`);
    assert.equal(await first.evaluate(`TmgJsonState.getItem('tmg-spotify-volume')`),'45');
    await first.evaluate(`TmgJsonState.setItem('tmg-spotify-verifier','fixture-verifier');TmgJsonState.setItem('tmg-spotify-client-id','fixture-client');TmgJsonState.setItem('tmg-spotify-redirect',${JSON.stringify(origin)});TmgJsonState.flush()`);
    callback=await browser.page();await callback.send('Page.addScriptToEvaluateOnNewDocument',{source:`const nativeFetch=fetch;window.fetch=(url,options)=>String(url).startsWith('https://accounts.spotify.com/api/token')?Promise.resolve(new Response(JSON.stringify({access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:3600,scope:'fixture'}),{status:200})):nativeFetch(url,options);window.close=()=>{window.callbackClosed=true;};Storage.prototype.setItem=function(){throw Error('Runtime browser writes are disabled');};`});
    await callback.send('Page.navigate',{url:'http://localhost:'+server.address().port+'/spotify-login.html?code=fixture-code'});await callback.waitFor(`window.callbackClosed===true`);
    const saved=JSON.parse(fs.readFileSync(path.join(root,'spotify-state.json'),'utf8')).values;
    assert.equal(JSON.parse(saved['tmg-spotify-auth']).access,'fixture-access','the callback writes JSON before closing');assert.equal(saved['tmg-spotify-verifier'],null);
    await first.waitFor(`JSON.parse(TmgJsonState.getItem('tmg-spotify-auth')||'null')?.access==='fixture-access'`);
    await first.evaluate(`TmgJsonState.removeItem('tmg-spotify-auth');TmgJsonState.flush()`);await second.evaluate(`TmgJsonState.refresh()`);assert.equal(await second.evaluate(`TmgJsonState.getItem('tmg-spotify-auth')`),null);
    assert.deepEqual([...first.errors,...second.errors,...callback.errors],[]);
  }finally{try{await callback?.close();await second?.close();await first?.close();await browser?.close();}finally{await new Promise(resolve=>server.close(resolve));}fs.rmSync(root,{recursive:true,force:true});if(oldHome===undefined)delete process.env.TMG_HOME;else process.env.TMG_HOME=oldHome;}
});
