'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {handleRequest}=require('../server/router');
const {launchChromium}=require('../TME/tests/chromium.cjs');

test('Open, New and restored projects hold the full loading bar for 500ms; Docs scroll areas meet their dropdown bars',async t=>{
  if(!process.env.TMG_CHROMIUM)return t.skip('Set TMG_CHROMIUM to a test browser.');
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'tmg-loading-ui-')),project=path.join(base,'existing');
  fs.mkdirSync(path.join(project,'TME/tme'),{recursive:true});
  fs.writeFileSync(path.join(project,'game.tsl'),'fps(60)');
  const previousHome=process.env.TMG_HOME;process.env.TMG_HOME=path.join(base,'state');
  const server=http.createServer(handleRequest);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser,page;
  try{
    browser=await launchChromium(process.env.TMG_CHROMIUM);page=await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride',{width:1280,height:850,deviceScaleFactor:1,mobile:false});
    await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`
      window.loadingRecords=[];let active;
      new MutationObserver(()=>{
        const overlay=document.getElementById('creating-overlay');
        if(active&&!active.element.isConnected){window.loadingRecords.push({fullAt:active.fullAt,held:active.fullAt===null?0:performance.now()-active.fullAt});active=null;}
        if(overlay&&!active)active={element:overlay,fullAt:null};
        if(active&&active.fullAt===null&&parseFloat(overlay?.querySelector('.creating-bar-fill')?.style.width)>=100)active.fullAt=performance.now();
      }).observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['style']});
    `});
    await page.send('Page.navigate',{url:origin+'/'});
    await page.waitFor(`typeof openProjectDialog==='function' && !document.getElementById('creating-overlay')`);
    await page.evaluate(`openProjectDialog()`);
    await page.evaluate(`document.getElementById('open-project-path').value=${JSON.stringify(project)};document.getElementById('open-project-btn').click()`);
    await page.waitFor(`loadingRecords.length===1`);
    let result=await page.evaluate(`loadingRecords[0]`);
    assert.notEqual(result.fullAt,null,'Open reaches 100% before closing');assert.ok(result.held>=500,'Open holds 100% for 500ms: '+result.held);
    await page.evaluate(`showNewProjectModal();document.getElementById('new-project-name').value='created';document.getElementById('new-project-path').value=${JSON.stringify(base)};document.getElementById('new-project-create').click()`);
    await page.waitFor(`loadingRecords.length===2`);
    result=await page.evaluate(`loadingRecords[1]`);
    assert.notEqual(result.fullAt,null,'New reaches 100% before closing');assert.ok(result.held>=500,'New holds 100% for 500ms: '+result.held);
    assert.ok(fs.existsSync(path.join(base,'created/game.tsl')));
    for(const type of ['tsl','tme','usage','api']){
      await page.evaluate(`showDocs(${JSON.stringify(type)})`);
      await page.waitFor(`document.querySelector('.docs-page:not([hidden]) .docs-topic-bar') && document.querySelector('.docs-page:not([hidden]) .docs-page-body')`);
      const gap=await page.evaluate(`(()=>{const page=document.querySelector('.docs-page:not([hidden])');return page.querySelector('.docs-page-body').getBoundingClientRect().top-page.querySelector('.docs-topic-bar').getBoundingClientRect().bottom})()`);
      assert.ok(Math.abs(gap)<1,type+' scrollbar starts directly below the dropdown bar: '+gap);
    }
    await page.send('Page.navigate',{url:origin+'/'});
    await page.waitFor(`loadingRecords.length===1`);
    result=await page.evaluate(`loadingRecords[0]`);
    assert.notEqual(result.fullAt,null,'Restore reaches 100% before closing');assert.ok(result.held>=500,'Restore holds 100% for 500ms: '+result.held);
    assert.deepEqual(page.errors,[]);
  }finally{
    try{await page?.close();await browser?.close();}finally{await new Promise(resolve=>server.close(resolve));}
    fs.rmSync(base,{recursive:true,force:true});if(previousHome===undefined)delete process.env.TMG_HOME;else process.env.TMG_HOME=previousHome;
  }
});
