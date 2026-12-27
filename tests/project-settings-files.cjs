'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const {handleRequest} = require('../server/router');

test('project file APIs and build settings enforce the active root and symbolic-link boundaries', async () => {
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'tmg-project-boundaries-'));
  const project=path.join(base,'game'), outside=path.join(base,'outside');
  fs.mkdirSync(path.join(project,'TME/tme'),{recursive:true}); fs.mkdirSync(path.join(project,'art/source'),{recursive:true}); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(project,'inside.txt'),'inside'); fs.writeFileSync(path.join(outside,'secret.txt'),'outside');
  fs.symlinkSync(outside,path.join(project,'external')); fs.symlinkSync(path.join(outside,'secret.txt'),path.join(project,'external-file.txt'));
  fs.symlinkSync(path.join(project,'inside.txt'),path.join(project,'safe-link.txt')); fs.symlinkSync(path.join(outside,'missing'),path.join(project,'broken'));
  const previousHome=process.env.TMG_HOME; process.env.TMG_HOME=path.join(base,'state');
  const server=http.createServer(handleRequest); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  async function api(endpoint,body) { const response=await fetch(origin+endpoint,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const data=await response.json();return {status:response.status,data}; }
  function query(endpoint,root=project,filename='inside.txt') { return endpoint+'?project='+encodeURIComponent(root)+'&path='+encodeURIComponent(filename); }
  try {
    assert.equal((await api(query('/api/files/read'))).status,403,'no root before project opens');
    assert.ok((await api('/api/project/open',{path:project})).data.opened);
    assert.equal((await api(query('/api/files/read'))).data.content,'inside');
    assert.equal((await api(query('/api/files/read',project,'safe-link.txt'))).data.content,'inside','links inside the project remain usable');
    for (const [root,filename] of [[outside,'secret.txt'],[project,'../outside/secret.txt'],[project,'external/secret.txt'],[project,'external-file.txt'],[project,'broken/file'],[project,path.join(outside,'secret.txt')]]) {
      for (const endpoint of ['/api/files/read','/api/files/raw']) assert.equal((await api(query(endpoint,root,filename))).status,403,endpoint+' '+filename);
    }
    fs.mkdirSync(path.join(project,'exports','game-linux'),{recursive:true});
    const names=(await api(query('/api/files/list',project,''))).data.entries.map(e=>e.name);
    assert.ok(!names.includes('external')&&!names.includes('external-file.txt')&&!names.includes('broken'));
    assert.ok(!names.includes('exports'),'exports folder is hidden from the TMG explorer');
    assert.ok(names.includes('safe-link.txt'));
    assert.equal((await api('/api/reveal',{project,path:outside})).status,403);
    assert.equal((await api('/api/reveal',{project,path:path.join(project,'missing-folder')})).status,404);
    if (process.platform === 'linux') {
      const bin=path.join(base,'bin'); fs.mkdirSync(bin); const marker=path.join(base,'reveal-opened');
      fs.writeFileSync(path.join(bin,'xdg-open'),'#!/bin/sh\nprintf "%s" "$1" > "'+marker+'"\n',{mode:0o755});
      const oldPath=process.env.PATH; process.env.PATH=bin+path.delimiter+oldPath;
      try {
        const revealed=await api('/api/reveal',{project,path:path.join(project,'exports')});
        assert.equal(revealed.status,200); assert.equal(revealed.data.ok,true);
        await new Promise(r=>setTimeout(r,100));
        assert.equal(fs.readFileSync(marker,'utf8'),path.join(project,'exports'));
      } finally { process.env.PATH=oldPath; }
    }
    assert.equal((await api('/api/file/read',{path:path.join(outside,'secret.txt')})).status,403);
    assert.equal((await api('/api/files',{path:outside})).status,403);
    for (const [endpoint,body] of [
      ['/api/files/write',{project:outside,path:'secret.txt',content:'changed'}],
      ['/api/files/write',{project,path:'external/secret.txt',content:'changed'}],
      ['/api/files/folder',{project,path:'external/new'}],
      ['/api/files/upload',{project,path:'external/secret.txt',data:Buffer.from('changed').toString('base64'),isBinary:true}],
      ['/api/files/rename',{project,path:'inside.txt',name:'../outside/secret.txt'}],
      ['/api/file/save',{path:path.join(outside,'secret.txt'),content:'changed'}]
    ]) assert.equal((await api(endpoint,body)).status,403,endpoint);
    assert.equal(fs.readFileSync(path.join(outside,'secret.txt'),'utf8'),'outside');
    assert.deepEqual((await api('/api/project/build-config')).data.config,{exclude:[]});
    fs.writeFileSync(path.join(project,'.tmeconfig'),JSON.stringify({exclude:[],custom:{keep:true}}));
    const saved=await api('/api/project/build-config',{project,exclude:['art/source/','tools','tools']});
    assert.equal(saved.status,200); assert.deepEqual(saved.data.config,{exclude:['art/source','tools'],custom:{keep:true}});
    fs.mkdirSync(path.join(project,'assets'),{recursive:true});
    fs.writeFileSync(path.join(project,'assets/icon.png'),Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
    const withNative=await api('/api/project/build-config',{project,exclude:['art/source'],native:{studioName:'My Studio',title:'My Game',appId:'com.example.mygame',versionName:'2.0.0',versionCode:'3',width:'800',height:600,orientation:'portrait',icon:'assets/icon.png'}});
    assert.equal(withNative.status,200);
    assert.deepEqual(withNative.data.config,{exclude:['art/source'],custom:{keep:true},native:{studioName:'My Studio',title:'My Game',appId:'com.example.mygame',versionName:'2.0.0',orientation:'portrait',versionCode:3,width:800,height:600,icon:'assets/icon.png'}});
    const noNative=await api('/api/project/build-config',{project,exclude:['art/source'],native:{title:'Only title'}});
    assert.equal(noNative.status,200); assert.deepEqual(noNative.data.config.native,{title:'Only title'});
    const excludedOnly=await api('/api/project/build-config',{project,exclude:['art/source']});
    assert.equal(excludedOnly.status,200); assert.deepEqual(excludedOnly.data.config.native,{title:'Only title'},'omitting native preserves existing native settings');
    for (const bad of [{appId:'not valid'},{icon:'missing.png'},{icon:'../outside/secret.txt'},{width:0},{orientation:'sideways'},{versionCode:0},{studioName:'bad/name'},{studioName:'..'}]) {
      assert.equal((await api('/api/project/build-config',{project,exclude:['art/source'],native:bad})).status,400,JSON.stringify(bad));
    }
    const original=fs.readFileSync(path.join(project,'.tmeconfig'),'utf8');
    for(const exclude of [['../outside'],['/tmp'],['.'],['tools/**']]) assert.equal((await api('/api/project/build-config',{project,exclude})).status,400);
    assert.equal(fs.readFileSync(path.join(project,'.tmeconfig'),'utf8'),original);
    fs.writeFileSync(path.join(project,'.tmeconfig'),'invalid json');
    assert.match((await api('/api/project/build-config')).data.warning,/Saving replaces/);
    assert.equal((await api('/api/project/build-config',{project,exclude:[]})).status,200,'Save repairs a malformed config');
    fs.unlinkSync(path.join(project,'.tmeconfig'));fs.symlinkSync(path.join(outside,'secret.txt'),path.join(project,'.tmeconfig'));
    assert.equal((await api('/api/project/build-config')).status,403);
    assert.equal((await api('/api/project/build-config',{project,exclude:[]})).status,403);
    await api('/api/project/close',{});
    assert.equal((await api(query('/api/files/read'))).status,403,'closed project cannot be reused');
    assert.equal((await api('/api/project/build-config')).status,403);
  } finally {
    await new Promise(resolve=>server.close(resolve));fs.rmSync(base,{recursive:true,force:true});
    if(previousHome===undefined)delete process.env.TMG_HOME;else process.env.TMG_HOME=previousHome;
  }
});
