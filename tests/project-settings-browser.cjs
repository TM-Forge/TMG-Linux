'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {handleRequest}=require('../server/router');
const {launchChromium}=require('../TME/tests/chromium.cjs');
test('Build Settings saves files and folders; Explorer hides TSL; right-click and all tool pickers stay in the app', async t=>{
  if(!process.env.TMG_CHROMIUM)return t.skip('Set TMG_CHROMIUM to a test browser.');
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'tmg-settings-ui-')),project=path.join(base,'game');
  for(const folder of ['TME/tme','TSL','art/source','tools'])fs.mkdirSync(path.join(project,folder),{recursive:true});
  fs.writeFileSync(path.join(project,'game.tsl'),'fps(60)');
  fs.writeFileSync(path.join(project,'.tmeconfig'),JSON.stringify({exclude:[],custom:{keep:true}}));
  const previousHome=process.env.TMG_HOME;process.env.TMG_HOME=path.join(base,'state');
  const keyDir=path.join(base,'keys'),previousKeyDir=process.env.TMR_ANDROID_KEY_DIR;process.env.TMR_ANDROID_KEY_DIR=keyDir;
  const server=http.createServer(handleRequest);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser,page;
  try{
    browser=await launchChromium(process.env.TMG_CHROMIUM);page=await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride',{width:1280,height:850,deviceScaleFactor:1,mobile:false});
    await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`localStorage.setItem('tmg-current-project',${JSON.stringify(project)});`});
    await page.send('Page.navigate',{url:origin+'/'});
    await page.waitFor(`window.currentProjectPath===${JSON.stringify(project)} && document.querySelector('.explorer-item[data-path="art"]') && !document.getElementById('creating-overlay')`);
    const folders=await page.evaluate(`Array.from(document.querySelectorAll('.explorer-item[data-type="folder"]')).map(e=>e.dataset.path)`);
    assert.ok(folders.includes('art'));assert.ok(!folders.includes('TME')&&!folders.includes('TSL'));
    assert.equal(await page.evaluate(`!document.body.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`),true,'native context menu is canceled on the main page');
    await page.evaluate(`document.querySelector('.explorer-item[data-path="art"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:900,clientY:150}))`);
    assert.match(await page.evaluate(`document.querySelector('.context-menu').textContent`),/Rename/,'custom Explorer context menu stays usable');
    await page.evaluate(`document.body.click();document.querySelector('.menu-item[data-menu="file"]').click();document.querySelector('[data-action="project-settings"]').click()`);
    await page.waitFor(`document.querySelector('#project-settings [data-action="save"]')?.disabled===false`);
    await page.evaluate(`document.getElementById('build-excludes').value='art/source'+String.fromCharCode(10)+'tools'+String.fromCharCode(10)+'notes.txt';
      document.getElementById('native-studio-name').value='Studio Name';
      document.getElementById('native-title').value='Native Settings Game';
      document.getElementById('native-app-id').value='com.example.settingsgame';
      document.getElementById('native-version-name').value='2.0.0';
      document.getElementById('native-version-code').value='3';
      document.getElementById('native-width').value='800';
      document.getElementById('native-height').value='600';
      document.getElementById('native-orientation').value='portrait';
      document.getElementById('native-disable-icon').click();
      document.querySelector('#project-settings [data-action="save"]').click()`);
    await page.waitFor(`document.querySelector('.project-settings-status').textContent==='Saved to .tmeconfig.'`);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(project,'.tmeconfig'),'utf8')),{exclude:['art/source','tools','notes.txt'],custom:{keep:true},native:{studioName:'Studio Name',title:'Native Settings Game',appId:'com.example.settingsgame',versionName:'2.0.0',orientation:'portrait',versionCode:3,width:800,height:600,icon:''}});
    assert.equal(await page.evaluate(`document.querySelector('.project-settings-folders')===null && document.querySelector('.project-settings-nav')===null`),true,'settings page stays inside one modal');
    const screenshot=await page.send('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/tmg-build-settings.png',Buffer.from(screenshot.data,'base64'));
    await page.evaluate(`document.querySelector('#project-settings .modal-close').click();handleMenuAction('project-settings')`);
    await page.waitFor(`document.getElementById('build-excludes')?.value.split(String.fromCharCode(10)).join(',')==='art/source,tools,notes.txt'`);
    assert.equal(await page.evaluate(`document.getElementById('native-title').value`),'Native Settings Game');
    assert.equal(await page.evaluate(`document.getElementById('native-studio-name').value`),'Studio Name');
    assert.equal(await page.evaluate(`document.getElementById('native-disable-icon').checked`),true);
    // Project Settings can create the APK signing key/certificate files (Node crypto, no Java).
    await page.evaluate(`document.getElementById('android-create-key').click()`);
    await page.waitFor(`document.getElementById('android-key-paths').dataset.ready==='1'`);
    const keyInfo=await page.evaluate(`(()=>{const p=document.getElementById('android-key-paths');return {text:p.textContent,fingerprint:p.dataset.fingerprint,result:document.getElementById('android-key-result').textContent};})()`);
    assert.match(keyInfo.text,/com\.example\.settingsgame\.key\.pem/);
    assert.match(keyInfo.text,/com\.example\.settingsgame\.cert\.pem/);
    assert.match(keyInfo.text,/com\.example\.settingsgame\.cert\.der/);
    assert.match(keyInfo.fingerprint,/^[0-9a-f]{64}$/);
    assert.match(keyInfo.result,/Created a new signing key/i);
    for(const file of ['com.example.settingsgame.key.pem','com.example.settingsgame.cert.pem','com.example.settingsgame.cert.der'])assert.ok(fs.existsSync(path.join(keyDir,file)),'Android signing file created: '+file);
    await page.evaluate(`document.getElementById('android-create-key').click()`);
    await page.waitFor(`document.getElementById('android-key-result').textContent.includes('already exists')`);
    assert.equal(await page.evaluate(`document.getElementById('android-key-paths').dataset.fingerprint`),keyInfo.fingerprint,'existing signing key is reused');
    await page.evaluate(`document.getElementById('build-excludes').value='../outside';document.querySelector('#project-settings [data-action="save"]').click()`);
    await page.waitFor(`document.querySelector('.project-settings-status.error')?.textContent.includes('project-relative')`);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(project,'.tmeconfig'),'utf8')).exclude,['art/source','tools','notes.txt']);
    await page.evaluate(`document.getElementById('build-excludes').value='art/source';document.getElementById('native-app-id').value='bad id';document.querySelector('#project-settings [data-action="save"]').click()`);
    await page.waitFor(`document.querySelector('.project-settings-status.error')?.textContent.includes('appId')`);
    await page.evaluate(`document.querySelector('#project-settings [data-action="cancel"]').click()`);
    for(const tool of ['tool-map','tool-tileset','tool-pixel']){
      await page.evaluate(`showDocs(${JSON.stringify(tool)})`);
      await page.waitFor(`Array.from(document.querySelectorAll('#docs-view iframe')).some(f=>f.getBoundingClientRect().width>0&&f.contentWindow?.TmgOpenDialog)`);
      assert.equal(await page.evaluate(`(()=>{const f=Array.from(document.querySelectorAll('#docs-view iframe')).find(f=>f.getBoundingClientRect().width>0);return !f.contentDocument.body.dispatchEvent(new f.contentWindow.MouseEvent('contextmenu',{bubbles:true,cancelable:true}))})()`),true,tool+' cancels the browser context menu');
    }
    await page.waitFor(`Array.from(document.querySelectorAll('#docs-view iframe')).some(f=>f.getBoundingClientRect().width>0&&f.contentDocument?.getElementById('start-new'))`);
    await page.evaluate(`window.pixelDoc=Array.from(document.querySelectorAll('#docs-view iframe')).find(f=>f.getBoundingClientRect().width>0).contentDocument;pixelDoc.getElementById('start-new').click();pixelDoc.getElementById('size-create').click();pixelDoc.querySelector('[data-act="import"]').click()`);
    await page.waitFor(`pixelDoc.getElementById('tmg-open-overlay')`);
    assert.equal(await page.evaluate(`pixelDoc.querySelector('input[type="file"]')===null && pixelDoc.querySelector('[data-act="home"]')===null`),true,'Pixel imports through the project picker');
    assert.deepEqual(page.errors,[]);
    console.log('Build Settings UI, persisted excludes, hidden TSL, custom Explorer menu, canceled browser menus and Pixel project picker passed.');
  }catch(error){console.error(error);throw error;}finally{
    try { await page?.close();await browser?.close(); } finally { await new Promise(resolve=>server.close(resolve)); }
    fs.rmSync(base,{recursive:true,force:true});if(previousHome===undefined)delete process.env.TMG_HOME;else process.env.TMG_HOME=previousHome;
    if(previousKeyDir===undefined)delete process.env.TMR_ANDROID_KEY_DIR;else process.env.TMR_ANDROID_KEY_DIR=previousKeyDir;
  }
});
