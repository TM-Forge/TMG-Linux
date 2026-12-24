'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {handleRequest}=require('../server/router');
test('app JSON updates are atomic, isolated from Spotify state, validated and restricted to the local app',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tmg-json-files-')),oldHome=process.env.TMG_HOME;process.env.TMG_HOME=root;
  const server=http.createServer(handleRequest);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
  async function api(body,headers={}){const response=await fetch(origin+'/api/state',body?{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)}:{headers});return {status:response.status,data:await response.json()};}
  async function rawStatus(headers){return new Promise((resolve,reject)=>{const request=http.request(origin+'/api/state',{headers},response=>{response.resume();response.on('end',()=>resolve(response.statusCode));});request.on('error',reject);request.end();});}
  try{
    assert.deepEqual((await api()).data.values,{});
    await api({changes:{'tmg-current-project':'/project','tmg-spotify-volume':'42','_spharmony_device_id':'fixture-device'}});
    const app=JSON.parse(fs.readFileSync(path.join(root,'app-state.json'),'utf8')),spotify=JSON.parse(fs.readFileSync(path.join(root,'spotify-state.json'),'utf8'));
    assert.deepEqual(app.values,{'tmg-current-project':'/project'});assert.equal(spotify.values['tmg-spotify-volume'],'42');
    for(const name of ['app-state.json','spotify-state.json'])assert.equal(fs.statSync(path.join(root,name)).mode&0o777,0o600);
    await Promise.all([api({changes:{'tmg-window-a':'A'}}),api({changes:{'tmg-window-b':'B'}})]);
    let values=(await api()).data.values;assert.equal(values['tmg-window-a'],'A');assert.equal(values['tmg-window-b'],'B');
    await api({changes:{'tmg-window-a':null}});
    await api({changes:{'tmg-window-a':'stale browser copy'},onlyMissing:true});assert.equal((await api()).data.values['tmg-window-a'],null,'a deleted key is not resurrected by migration');
    const before=fs.readFileSync(path.join(root,'app-state.json'),'utf8');
    for(const changes of [{'outside':'bad'},{'tmg-value':42},{'tmg-value':{}},['bad']])assert.equal((await api({changes})).status,400);
    assert.equal(fs.readFileSync(path.join(root,'app-state.json'),'utf8'),before);
    assert.equal((await api(null,{Origin:'https://unrelated.invalid'})).status,403);
    assert.equal(await rawStatus({Host:'unrelated.invalid'}),403);
    assert.equal(await rawStatus({Host:'['}),403);
    assert.equal((await api(null,{'Sec-Fetch-Site':'cross-site'})).status,403);
    assert.ok(!fs.readdirSync(root).some(name=>name.endsWith('.tmp')));
    fs.writeFileSync(path.join(root,'app-state.json'),'invalid JSON');
    assert.equal((await api({changes:{'tmg-window-c':'C'}})).status,400);
    assert.equal(fs.readFileSync(path.join(root,'app-state.json'),'utf8'),'invalid JSON','an unreadable state file is not replaced with defaults');
    fs.unlinkSync(path.join(root,'app-state.json'));fs.writeFileSync(path.join(root,'outside.json'),'outside');fs.symlinkSync(path.join(root,'outside.json'),path.join(root,'app-state.json'));
    assert.equal((await api()).status,500);assert.equal(fs.readFileSync(path.join(root,'outside.json'),'utf8'),'outside');
  }finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(root,{recursive:true,force:true});if(oldHome===undefined)delete process.env.TMG_HOME;else process.env.TMG_HOME=oldHome;}
});
