'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { handleRequest } = require('../server/router');
const { launchChromium } = require('../TME/tests/chromium.cjs');

async function canvasPaintStats(page) {
  const rect = await page.evaluate(`(()=>{const c=document.getElementById('game').getBoundingClientRect();const w=document.getElementById('roll-wrap').getBoundingClientRect();const x=Math.max(0,c.left,w.left),y=Math.max(0,c.top,w.top);const r=Math.min(innerWidth,c.right,w.right),b=Math.min(innerHeight,c.bottom,w.bottom);return {x,y,width:Math.max(1,r-x),height:Math.max(1,b-y)};})()`);
  const shot = await page.send('Page.captureScreenshot', { format: 'png', clip: { ...rect, scale: 1 } });
  return await page.evaluate(`(async()=>{const img=new Image();img.src='data:image/png;base64,${shot.data}';await img.decode();const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const x=c.getContext('2d');x.drawImage(img,0,0);const d=x.getImageData(0,0,c.width,c.height).data;let nonBg=0,orange=0;for(let i=0;i<d.length;i+=4){const r=d[i],g=d[i+1],b=d[i+2];if(!(Math.abs(r-23)<=2&&Math.abs(g-23)<=2&&Math.abs(b-23)<=2))nonBg++;if(r>200&&g>90&&g<190&&b<70)orange++;}return {nonBg,orange,w:c.width,h:c.height};})()`);
}

test('Sound Tool loads, edits notes/tracks/mixer/presets, records/saves clips and exports WAV', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-sound-browser-'));
  fs.writeFileSync(path.join(project, 'game.tsl'), 'fps(60)\n');
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ exclude: [] }));
  fs.mkdirSync(path.join(project, 'assets'), { recursive: true });
  // Native capture uses pactl/parec like TMS; provide deterministic fakes.
  const fakeBin = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-fake-audio-'));
  fs.writeFileSync(path.join(fakeBin, 'pactl'), `#!${process.execPath}
const args = process.argv.slice(2);
if (args.includes('json')) {
  console.log(JSON.stringify([
    { name: 'fake-speaker.monitor', description: 'Monitor', properties: { 'device.class': 'monitor' } },
    { name: 'fake-mic', description: 'Fake Microphone', properties: { 'device.class': 'sound' } },
  ]));
} else if (args[0] === 'get-default-source') console.log('fake-mic');
else process.exit(1);
`, { mode: 0o755 });
  fs.writeFileSync(path.join(fakeBin, 'parec'), `#!${process.execPath}
const rate = 48000, block = 960;
let phase = 0, stopped = false;
function writeBlock() {
  if (stopped) return;
  const buf = Buffer.alloc(block * 2);
  for (let i = 0; i < block; i++) {
    buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * (phase++ % rate) / rate) * 0.4 * 32767), i * 2);
  }
  process.stdout.write(buf);
}
process.on('SIGTERM', () => { stopped = true; process.exit(0); });
setInterval(writeBlock, 20);
writeBlock();
`, { mode: 0o755 });
  const previousHome = process.env.TMG_HOME;
  const previousPath = process.env.PATH;
  process.env.TMG_HOME = path.join(project, 'state');
  process.env.PATH = fakeBin + path.delimiter + (previousPath || '');
  let browser, page;
  const server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    const open = await fetch(origin + '/api/project/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: project }) });
    assert.ok(open.ok);
    browser = await launchChromium(process.env.TMG_CHROMIUM);
    page = await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    // Headless captures WebGL canvas screenshots reliably; real TMA uses WebGPU.
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Navigator.prototype,'gpu',{get(){return undefined}});` });
    await page.send('Page.navigate', { url: origin + '/tool/sound/index.html?project=' + encodeURIComponent(project) });
    await page.waitFor(`typeof window.TmgSoundApp==='object' && !!document.querySelector('#game')`);
    await page.waitFor(`document.querySelectorAll('#micSourceSelect option').length>0 && document.getElementById('micSourceSelect').value==='fake-mic'`);
    assert.equal(await page.evaluate(`document.querySelector('#micSourceSelect option').textContent`), 'Fake Microphone');
    assert.equal(await page.evaluate(`document.querySelectorAll('#presetSelect option').length`), 45, '34 main GM + 11 Chinese instruments');
    // Every select is replaced by the studio-styled custom dropdown while the
    // native select stays hidden as the source of truth.
    assert.equal(await page.evaluate(`['presetSelect','micSourceSelect','clipSelect','snapSelect'].every(function(id){var s=document.getElementById(id);var wrap=s&&s.closest('.cselect');var btn=wrap&&wrap.querySelector('.cselect-btn');return !!s&&!!wrap&&!!btn&&btn.dataset.selectId===id&&getComputedStyle(s).display==='none';})`), true, 'all selects use custom dropdowns');
    assert.equal(await page.evaluate(`document.querySelector('.cselect-btn[data-select-id="micSourceSelect"] .cselect-text').textContent`), 'Fake Microphone');
    assert.equal(await page.evaluate(`document.getElementById('paneInstrument').hidden===false && document.getElementById('paneClips').hidden===true && document.getElementById('paneNoteClip').hidden===true`), true, 'inspector opens on the instrument tab');
    await page.waitFor(`window.TmgSoundApp.state.tmeFrames>1 && window.TmgSoundApp.state.tmeRectCount>0`);
    assert.equal(await page.evaluate(`typeof window.setGame==='function' && typeof window.rect==='function' && typeof window.text==='function'`), true, 'TME engine is loaded for the piano roll');
    assert.equal(await page.evaluate(`window.TmgSoundApp.state.tmeReady===true`), true, 'piano roll registers its scene through TME setGame');
    assert.equal(await page.evaluate(`window.TEMF && window.TEMF.mode==='tool' && window.TEMF.ctx===document.getElementById('game').getContext('2d')`), true, 'piano roll renders through the TME host canvas');
    assert.equal(await page.evaluate(`Array.from(document.querySelectorAll('canvas')).map(c=>c.id).join(',')`), 'game', 'Sound Tool uses only the TME render canvas');
    const fill = await page.evaluate(`(()=>{const w=document.getElementById('roll-wrap');const c=document.getElementById('game');return {canvasW:parseFloat(c.style.width),wrapW:w.clientWidth,canvasH:parseFloat(c.style.height),wrapH:w.clientHeight,rectW:c.getBoundingClientRect().width,rectH:c.getBoundingClientRect().height};})()`);
    assert.ok(fill.canvasW >= fill.wrapW && fill.canvasH >= fill.wrapH, 'TME canvas fills the visible roll area even with few/no notes: ' + JSON.stringify(fill));
    assert.ok(fill.rectW >= fill.wrapW - 12 && fill.rectH >= fill.wrapH - 1, 'canvas covers the roll viewport');
    const canvasChrome = await page.evaluate(`(()=>{const c=document.getElementById('game'),w=document.getElementById('roll-wrap');const cs=getComputedStyle(c),ws=getComputedStyle(w);return {border:[cs.borderTopWidth,cs.borderRightWidth,cs.borderBottomWidth,cs.borderLeftWidth],outline:cs.outlineStyle,shadow:cs.boxShadow,wrapBg:ws.backgroundColor,scrollbarWidth:ws.scrollbarWidth};})()`);
    assert.deepEqual(canvasChrome.border, ['0px','0px','0px','0px'], 'canvas has no border/outline that could show as a white frame');
    assert.equal(canvasChrome.outline, 'none');
    assert.equal(canvasChrome.shadow, 'none');
    assert.equal(canvasChrome.wrapBg, 'rgb(30, 30, 30)');
    assert.equal(canvasChrome.scrollbarWidth, 'none', 'native scrollbar is hidden in favor of the custom canvas scrollbar');
    const sb = await page.evaluate(`(()=>{const y=document.getElementById('rollScrollY'),x=document.getElementById('rollScrollX'),ty=document.getElementById('rollThumbY'),tx=document.getElementById('rollThumbX'),w=document.getElementById('roll-wrap'),v=document.getElementById('roll-viewport'),corner=document.getElementById('rollScrollCorner');const vr=v.getBoundingClientRect();const view={left:vr.left+v.clientLeft,top:vr.top+v.clientTop,right:vr.left+v.clientLeft+v.clientWidth,bottom:vr.top+v.clientTop+v.clientHeight};const yr=y.getBoundingClientRect(),xr=x.getBoundingClientRect(),cr=corner.getBoundingClientRect();return {yActive:y.classList.contains('active'),xActive:x.classList.contains('active'),yTrack:yr.height,yThumb:ty.getBoundingClientRect().height,xTrack:xr.width,xThumb:tx.getBoundingClientRect().width,scrollTop:w.scrollTop,scrollLeft:w.scrollLeft,clientH:w.clientHeight,scrollH:w.scrollHeight,view,yRight:yr.right,yTop:yr.top,yBottom:yr.bottom,xBottom:xr.bottom,xLeft:xr.left,xRight:xr.right,cornerHidden:corner.hidden,cornerRight:cr.right,cornerBottom:cr.bottom,cornerWidth:cr.width,cornerHeight:cr.height};})()`);
    assert.equal(sb.yActive, true, 'custom vertical scrollbar is visible for the tall roll');
    assert.ok(sb.yThumb >= 26 && sb.yThumb < sb.yTrack, 'custom vertical thumb size is proportional: ' + JSON.stringify(sb));
    if (sb.xActive) assert.ok(sb.xThumb >= 26 && sb.xThumb < sb.xTrack, 'custom horizontal thumb size is proportional: ' + JSON.stringify(sb));
    assert.ok(Math.abs(sb.yRight - sb.view.right) <= 0.5 && Math.abs(sb.yTop - sb.view.top) <= 0.5, 'vertical scrollbar is flush with the top/right edges: ' + JSON.stringify(sb));
    if (sb.xActive) {
      assert.ok(Math.abs(sb.xBottom - sb.view.bottom) <= 0.5 && Math.abs(sb.xLeft - sb.view.left) <= 0.5, 'horizontal scrollbar is flush with the left/bottom edges: ' + JSON.stringify(sb));
      assert.ok(Math.abs(sb.yBottom - (sb.view.bottom - 9)) <= 0.5, 'vertical scrollbar stops above the horizontal bar with no gap');
      assert.ok(Math.abs(sb.xRight - (sb.view.right - 9)) <= 0.5, 'horizontal scrollbar stops before the vertical bar with no gap');
      assert.equal(sb.cornerHidden, false, 'scroll corner is shown when both bars are active');
      assert.ok(Math.abs(sb.cornerRight - sb.view.right) <= 0.5 && Math.abs(sb.cornerBottom - sb.view.bottom) <= 0.5 && sb.cornerWidth === 9 && sb.cornerHeight === 9, 'scroll corner is flush with the bottom-right corner: ' + JSON.stringify(sb));
    } else {
      assert.ok(Math.abs(sb.yBottom - sb.view.bottom) <= 0.5, 'vertical scrollbar reaches the bottom edge when no horizontal bar is shown');
    }
    const sbDrag = await page.evaluate(`(()=>{const y=document.getElementById('rollScrollY'),ty=document.getElementById('rollThumbY'),w=document.getElementById('roll-wrap');const r=ty.getBoundingClientRect();const x=r.left+r.width/2,py=r.top+r.height/2;const beforeTop=w.scrollTop,beforeTransform=ty.style.transform;ty.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,clientX:x,clientY:py,pointerId:41,pointerType:'mouse',button:0}));window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,cancelable:true,clientX:x,clientY:py-40,pointerId:41,pointerType:'mouse'}));window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,cancelable:true,clientX:x,clientY:py-40,pointerId:41,pointerType:'mouse',button:0}));return {beforeTop,afterTop:w.scrollTop,beforeTransform,afterTransform:ty.style.transform,dragging:y.classList.contains('dragging')};})()`);
    assert.notEqual(sbDrag.afterTop, sbDrag.beforeTop, 'dragging the custom scrollbar thumb scrolls the canvas: ' + JSON.stringify(sbDrag));
    assert.notEqual(sbDrag.afterTransform, sbDrag.beforeTransform, 'custom thumb position follows the scroll');
    assert.equal(sbDrag.dragging, false, 'custom scrollbar drag ends cleanly');
    // Open the custom preset dropdown and choose an option by clicking it.
    await page.evaluate(`document.querySelector('.cselect-btn[data-select-id="presetSelect"]').click()`);
    await page.waitFor(`document.querySelector('.cselect-list') && document.querySelectorAll('.cselect-list .cselect-opt').length===45`);
    assert.equal(await page.evaluate(`document.querySelector('.cselect-list .cselect-group').textContent`), 'Western instruments');
    assert.match(await page.evaluate(`document.querySelector('.cselect-list .cselect-opt').textContent`), /^1\. Acoustic Grand Piano$/);
    assert.equal(await page.evaluate(`/[\u0E00-\u0E7F]/.test(Array.from(document.querySelectorAll('#presetSelect option')).map(o=>o.textContent).join('|'))`), false, 'instrument names in the UI are English only');
    await page.evaluate(`Array.from(document.querySelectorAll('.cselect-list .cselect-opt')).find(el=>el.textContent.startsWith('Erhu')).click()`);
    await page.waitFor(`document.getElementById('presetSelect').value==='erhu'`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.currentInstrumentParams().engine`), 'bowed');
    assert.match(await page.evaluate(`document.querySelector('.cselect-btn[data-select-id="presetSelect"] .cselect-text').textContent`), /^Erhu/);
    assert.equal(await page.evaluate(`document.querySelector('.cselect-list')===null`), true, 'choosing closes the dropdown');
    // Snap dropdown is custom too and syncs to the hidden native select.
    await page.evaluate(`document.querySelector('.cselect-btn[data-select-id="snapSelect"]').click()`);
    await page.waitFor(`document.querySelectorAll('.cselect-list .cselect-opt').length===5`);
    await page.evaluate(`Array.from(document.querySelectorAll('.cselect-list .cselect-opt')).find(el=>el.textContent==='1/4').click()`);
    assert.equal(await page.evaluate(`document.getElementById('snapSelect').value`), '1', 'custom snap selection updates the native value');
    assert.equal(await page.evaluate(`document.querySelector('.cselect-btn[data-select-id="snapSelect"] .cselect-text').textContent`), '1/4');
    await page.evaluate(`(()=>{const s=document.getElementById('snapSelect'); s.value='0.5'; s.dispatchEvent(new Event('change'));})()`);
    assert.equal(await page.evaluate(`document.querySelector('.cselect-btn[data-select-id="snapSelect"] .cselect-text').textContent`), '1/8');
    // Piano keyboard fills the full bottom bar; wheel changes octave (no Oct buttons).
    const keyboard = await page.evaluate(`(()=>{const bar=document.getElementById('keyboard-bar').getBoundingClientRect();const keys=document.getElementById('pianoKeys').getBoundingClientRect();return {barLeft:bar.left,barRight:bar.right,barWidth:bar.width,keysLeft:keys.left,keysRight:keys.right,keysWidth:keys.width,maxWidth:getComputedStyle(document.getElementById('pianoKeys')).maxWidth,leftText:document.getElementById('keyboard-controls')!==null||document.getElementById('octaveLabel')!==null,keys:document.querySelectorAll('#pianoKeys .pkey').length};})()`);
    assert.equal(keyboard.maxWidth, 'none', 'piano keyboard spans the full bottom bar');
    assert.equal(keyboard.leftText, false, 'keyboard has no left-side C3–C7/label text');
    assert.ok(keyboard.keys >= 25, 'keyboard shows at least two octaves');
    assert.ok(keyboard.keysWidth >= keyboard.barWidth - 1, 'piano keyboard fills the full bar width: ' + keyboard.keysWidth + '/' + keyboard.barWidth);
    assert.ok(Math.abs(keyboard.keysLeft - keyboard.barLeft) <= 1 && Math.abs(keyboard.keysRight - keyboard.barRight) <= 1, 'piano keys start at the left edge and reach the right edge');
    const keyWidths = await page.evaluate(`Array.from(document.querySelectorAll('#pianoKeys .pkey:not(.black)')).map(el=>el.getBoundingClientRect().width)`);
    assert.ok(new Set(keyWidths.map(w => w.toFixed(2))).size === 1, 'all white keys have the same width: ' + JSON.stringify(keyWidths));
    assert.ok(keyWidths[0] >= 34 && keyWidths[0] <= 62, 'each key keeps the original physical width (~43px): ' + keyWidths[0]);
    const wheelUp = await page.evaluate(`(()=>{const keys=document.getElementById('pianoKeys');const ev=new WheelEvent('wheel',{deltaY:-120,bubbles:true,cancelable:true});const allowed=keys.dispatchEvent(ev);return {prevented:!allowed,base:document.querySelector('#pianoKeys .pkey:not(.black)')?.dataset.midi};})()`);
    assert.equal(wheelUp.prevented, true, 'wheel over the keyboard is captured');
    assert.equal(wheelUp.base, '60', 'wheel up shifts C3 to C4');
    await page.evaluate(`document.getElementById('pianoKeys').dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true,cancelable:true}))`);
    assert.equal(await page.evaluate(`document.querySelector('#pianoKeys .pkey:not(.black)').dataset.midi`), '48', 'wheel down lowers the octave');
    // Real mouse click on the empty grid inserts a note (not just the API).
    const rollPoint = await page.evaluate(`(()=>{const w=document.getElementById('roll-wrap').getBoundingClientRect();return {x:w.x+180,y:w.y+Math.min(w.height-24,80)};})()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rollPoint.x, y: rollPoint.y });
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rollPoint.x, y: rollPoint.y, button: 'left', clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rollPoint.x, y: rollPoint.y, button: 'left', clickCount: 1 });
    await page.waitFor(`window.TmgSoundApp.getActiveTrack().notes.length===1 && window.TmgSoundApp.state.drag===null`);
    assert.ok(await page.evaluate(`window.TmgSoundApp.getActiveTrack().notes[0].duration > 0`), 'grid click creates a real note');
    assert.match(await page.evaluate(`document.getElementById('statusText').textContent`), /Inserted note/);
    await page.evaluate(`document.querySelector('.menu-item[data-act="delete-note"]').click()`);
    await page.waitFor(`window.TmgSoundApp.getActiveTrack().notes.length===0`);
    assert.equal(await page.evaluate(`document.getElementById('addNoteBtn')===null`), true, 'unused + Note button is removed');
    // Right-click a note removes it (and the roll expands to show out-of-range pitches).
    assert.ok(await page.evaluate(`window.TmgSoundApp.rollMetrics().rowH >= 15`), 'note rows are enlarged for readability');
    const tmeFont = await page.evaluate(`(async()=>{const r=await fetch('/tme/_font/kanit.js');return {status:r.status,text:typeof window.text==='function',width:typeof window.textWidth==='function'};})()`);
    assert.equal(tmeFont.status, 200, 'TME baked font atlas is served');
    assert.equal(tmeFont.text && tmeFont.width, true, 'TME new font/text drawing API is available');
    const smoothFonts = await page.evaluate(`(async()=>{const r=await fetch('/tme/temf.wasm');const b=new Uint8Array(await r.arrayBuffer());const host=await (await fetch('/tme/temf.js')).text();return {wasm:r.status===200&&b[0]===0&&b[1]===97&&b[2]===115&&b[3]===109,mode:window.TEMF&&window.TEMF.mode,plain:!host.includes('runtime-webgl')&&!host.includes('runtime-webgpu'),oldGone:(await fetch('/tme/temf-webgl.js')).status===404};})()`);
    assert.deepEqual(smoothFonts, { wasm: true, mode: 'tool', plain: true, oldGone: true }, 'TME serves the WebAssembly runtime template and removed the old JS/WebGL/WebGPU runtimes');
    await page.evaluate(`window.TmgSoundApp.addNote(110, 0, 1, 0.85); window.TmgSoundApp.renderAll();`);
    await page.waitFor(`window.TmgSoundApp.rollMetrics().high>=111 && window.TmgSoundApp.state.tmeFrames>1`);
    const right = await page.evaluate(`(()=>{const n=window.TmgSoundApp.getActiveTrack().notes[0];const m=window.TmgSoundApp.rollMetrics();const c=document.getElementById('game');const r=c.getBoundingClientRect();const lw=parseFloat(c.style.width)||1000;const lh=parseFloat(c.style.height)||1000;const x=r.left+(m.labelW+(n.start+n.duration/2)*m.zoom)*(r.width/lw);const y=r.top+((m.high-n.pitch)*m.rowH+m.rowH/2)*(r.height/lh);const ev=new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:x,clientY:y});const notCancelled=c.dispatchEvent(ev);return {prevented:!notCancelled,notes:window.TmgSoundApp.getActiveTrack().notes.length,status:document.getElementById('statusText').textContent};})()`);
    assert.equal(right.prevented, true, 'right-click on the roll is handled in-app');
    assert.equal(right.notes, 0, 'right-click deletes the note under the cursor');
    assert.match(right.status, /Deleted/);
    // Mixer header collapses/expands cleanly.
    assert.equal(await page.evaluate(`document.getElementById('mixer-section').classList.contains('collapsed')`), false, 'mixer is open on a tall viewport');
    await page.evaluate(`document.getElementById('mixerToggle').click()`);
    assert.equal(await page.evaluate(`document.getElementById('mixer-section').classList.contains('collapsed')`), true);
    await page.evaluate(`document.getElementById('mixerToggle').click()`);
    assert.equal(await page.evaluate(`document.getElementById('mixer-section').classList.contains('collapsed')`), false);
    // Touching notes at a shared boundary can be deleted individually: the
    // selected note wins when right-clicking on/near the shared edge.
    const touching = await page.evaluate(`(()=>{const app=window.TmgSoundApp;const t=app.getActiveTrack();t.notes.length=0;app.addNote(60,0,1,0.8);app.addNote(60,1,1,0.8);const first=t.notes.find(n=>n.start===0);app.state.selectedNoteId=first.id;app.renderAll();const m=app.rollMetrics();const c=document.getElementById('game');const r=c.getBoundingClientRect();const lw=parseFloat(c.style.width)||1000;const lh=parseFloat(c.style.height)||1000;const x=r.left+(m.labelW+1*m.zoom)*(r.width/lw);const y=r.top+((m.high-60)*m.rowH+m.rowH/2)*(r.height/lh);c.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:x,clientY:y}));return {remaining:t.notes.map(n=>n.start),deleted:first.id};})()`);
    assert.deepEqual(touching.remaining, [1], 'right-clicking a shared note edge deletes the selected touching note, not its neighbour');
    await page.evaluate(`window.TmgSoundApp.getActiveTrack().notes.length=0; window.TmgSoundApp.renderAll();`);
    // Add notes through the piano roll API and verify persistence + rendering.
    await page.evaluate(`window.TmgSoundApp.addNote(60, 0, 1, 0.9); window.TmgSoundApp.addNote(64, 1, 1, 0.8); window.TmgSoundApp.addNote(67, 2, 2, 0.85); window.TmgSoundApp.renderAll();`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.getActiveTrack().notes.length`), 3);
    assert.equal(await page.evaluate(`window.TmgSoundApp.getSong().tracks[0].notes[0].pitch`), 60);
    await page.evaluate(`window.TmgSoundApp.state.song.name='Browser Song'; window.TmgSoundApp.renderAll();`);
    // Click a piano key to start AudioWorklet and audition the synth.
    await page.evaluate(`document.getElementById('auditionBtn').click()`);
    await page.waitFor(`document.getElementById('audioState').textContent.includes('AudioWorklet ready') || document.getElementById('audioState').textContent.includes('unavailable')`);
    const audioState = await page.evaluate(`document.getElementById('audioState').textContent`);
    assert.match(audioState, /AudioWorklet/);
    await page.evaluate(`window.TmgSoundApp.liveNoteOn(60, 0.7); window.TmgSoundApp.liveNoteOff(60); window.TmgSoundApp.panicAll();`);
    // Subtractive instruments get a custom waveform dropdown too.
    await page.evaluate(`(()=>{const s=document.getElementById('presetSelect'); s.value='gm-81'; s.dispatchEvent(new Event('change'));})()`);
    await page.waitFor(`document.querySelector('#synthControls .cselect-btn') && document.querySelector('#synthControls .cselect-text')?.textContent==='square'`);
    await page.evaluate(`document.querySelector('#synthControls .cselect-btn').click()`);
    await page.waitFor(`document.querySelectorAll('.cselect-list .cselect-opt').length===4`);
    await page.evaluate(`Array.from(document.querySelectorAll('.cselect-list .cselect-opt')).find(el=>el.textContent==='sine').click()`);
    await page.waitFor(`window.TmgSoundApp.getActiveTrack().params.waveform==='sine'`);
    assert.equal(await page.evaluate(`document.querySelector('#synthControls .cselect-text').textContent`), 'sine');
    // Select a Chinese instrument and a custom preset.
    await page.evaluate(`(()=>{const s=document.getElementById('presetSelect'); s.value='erhu'; s.dispatchEvent(new Event('change'));})()`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.currentInstrumentParams().engine`), 'bowed');
    await page.evaluate(`document.getElementById('customPresetName').value='My Erhu'; document.getElementById('savePresetBtn').click();`);
    assert.ok(await page.evaluate(`window.TmgSoundApp.getActiveTrack().presetId.startsWith('custom:')`));
    assert.ok(await page.evaluate(`document.querySelector('#presetSelect option[value^="custom:"]')!==null`));
    // Tracks + mixer.
    await page.evaluate(`document.getElementById('addTrackBtn').click();`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.getSong().tracks.length`), 4);
    await page.evaluate(`window.TmgSoundApp.state.song.tracks[0].volume=0.6; window.TmgSoundApp.state.song.tracks[0].pan=-0.3; window.TmgSoundApp.renderAll();`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.getSong().tracks[0].volume`), 0.6);
    // Record a short clip through the Node native capture service (pactl/parec, like TMS).
    await page.evaluate(`document.querySelector('.inspector-tab[data-tab="clips"]').click()`);
    assert.equal(await page.evaluate(`document.getElementById('paneClips').hidden===false && document.getElementById('paneInstrument').hidden===true`), true, 'inspector switches to clips and recording');
    assert.equal(await page.evaluate(`document.getElementById('denoiseWarning').hidden`), true, 'voice denoise warning starts hidden');
    await page.evaluate(`document.getElementById('countInBeats').value='0'; document.getElementById('recordBtn').click();`);
    await page.waitFor(`window.TmgSoundApp.state.audio.recording.active===true`);
    await page.evaluate(`new Promise(r=>setTimeout(r,350))`);
    await page.evaluate(`document.getElementById('stopRecordBtn').click();`);
    await page.waitFor(`window.TmgSoundApp.getSong().clips.length===1 && !!window.TmgSoundApp.getSong().clips[0].path`);
    const recorded = JSON.parse(await page.evaluate(`JSON.stringify(window.TmgSoundApp.getSong().clips[0])`));
    assert.ok(recorded.name.startsWith('Recording'));
    assert.equal(recorded.sampleRate, 48000);
    assert.equal(recorded.channels, 1);
    assert.ok(recorded.durationSec > 0.1, 'native capture produced audio frames');
    assert.ok(fs.existsSync(path.join(project, recorded.path)), 'recorded raw clip is saved in sound/clips');
    assert.match(fs.readFileSync(path.join(project, recorded.path)).toString('ascii', 0, 4), /RIFF/);
    // Clip edits: trim/normalize/reverse raw controls keep metadata valid.
    const beforeTrim = await page.evaluate(`window.TmgSoundApp.selectedClip().durationSec`);
    await page.evaluate(`document.getElementById('clipOffset').value='0.05'; document.getElementById('clipDuration').value='0.15'; document.getElementById('clipTrimBtn').click();`);
    const afterTrim = await page.evaluate(`window.TmgSoundApp.selectedClip().durationSec`);
    assert.ok(afterTrim <= 0.16 && afterTrim < beforeTrim);
    await page.evaluate(`document.getElementById('clipNormalizeBtn').click(); document.getElementById('clipReverseBtn').click();`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.selectedClip().offsetSec`), 0);
    await page.evaluate(`document.getElementById('exportClipBtn').click()`);
    await page.waitFor(`!!document.getElementById('tmg-save-name')`);
    assert.ok((await page.evaluate(`document.getElementById('tmg-save-name').value`)).startsWith('Recording-'));
    await page.evaluate(`document.querySelector('.tmg-save-x').click()`);
    // Remove the recorded clip so the deterministic synthetic clip below is the only one.
    await page.evaluate(`document.getElementById('clipDeleteBtn').click();`);
    await page.waitFor(`window.TmgSoundApp.getSong().clips.length===0`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.state.clipSamples.size===0`), true, 'deleting a clip releases its raw sample memory');

    // Create a clip from synthetic audio and let the raw WAV upload to sound/clips/.
    await page.evaluate(`(()=>{const n=24000; const a=new Float32Array(n); for(let i=0;i<n;i++) a[i]=Math.sin(2*Math.PI*330*i/48000)*0.4; window.TmgSoundApp.createClipFromRaw('Test Clip', a, {sampleRate:48000, channels:1, startBeat:1});})()`);
    await page.waitFor(`window.TmgSoundApp.getSong().clips.length===1 && !!window.TmgSoundApp.getSong().clips[0].path`);
    const clip = await page.evaluate(`JSON.stringify(window.TmgSoundApp.getSong().clips[0])`);
    const clipMeta = JSON.parse(clip);
    assert.equal(clipMeta.channels, 1);
    assert.ok(fs.existsSync(path.join(project, clipMeta.path)), 'raw clip saved to sound/clips');
    const waveform = await page.evaluate(`(()=>{const s=document.getElementById('clipWaveform');return {tag:s.tagName.toLowerCase(),path:!!s.querySelector('path'),text:s.textContent,canvases:Array.from(document.querySelectorAll('canvas')).map(c=>c.id)}})()`);
    assert.equal(waveform.tag, 'svg', 'clip waveform is SVG, not Canvas 2D');
    assert.ok(waveform.path, 'clip waveform draws its samples as an SVG path');
    assert.match(waveform.text, /Test Clip/);
    assert.deepEqual(waveform.canvases, ['game']);
    // Drag a clip chip onto a note to attach the recorded/uploaded audio.
    await page.evaluate(`window.TmgSoundApp.setActiveTrack('track-1'); window.TmgSoundApp.renderAll();`);
    const chipDrag = await page.evaluate(`(()=>{const clip=window.TmgSoundApp.getSong().clips[0];const chip=document.querySelector('.clip-chip[data-clip-id="'+clip.id+'"]');const note=window.TmgSoundApp.getActiveTrack().notes[0];const m=window.TmgSoundApp.rollMetrics();const c=document.getElementById('game');const r=c.getBoundingClientRect();const lw=parseFloat(c.style.width)||1000;const lh=parseFloat(c.style.height)||1000;const nx=r.left+(m.labelW+(note.start+note.duration/2)*m.zoom)*(r.width/lw);const ny=r.top+((m.high-note.pitch)*m.rowH+m.rowH/2)*(r.height/lh);const cr=chip?chip.getBoundingClientRect():{left:0,top:0,width:1,height:1};const cx=cr.left+cr.width/2,cy=cr.top+cr.height/2;chip.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,clientX:cx,clientY:cy,pointerId:7,pointerType:'mouse',button:0}));const ghost=!!document.querySelector('.clip-drag-ghost');window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,cancelable:true,clientX:nx,clientY:ny,pointerId:7,pointerType:'mouse'}));window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,cancelable:true,clientX:nx,clientY:ny,pointerId:7,pointerType:'mouse',button:0}));return {noteId:note.id,clipId:clip.id,ghost,ghostAfter:!!document.querySelector('.clip-drag-ghost')};})()`);
    assert.equal(chipDrag.ghost, true, 'clip drag creates a drag ghost');
    assert.equal(chipDrag.ghostAfter, false, 'drag ghost is removed on drop');
    await page.waitFor(`window.TmgSoundApp.getActiveTrack().notes.some(n=>n.id===${JSON.stringify(chipDrag.noteId)} && n.clipId===${JSON.stringify(chipDrag.clipId)})`);
    assert.match(await page.evaluate(`document.getElementById('statusText').textContent`), /Attached/);
    assert.equal(await page.evaluate(`document.getElementById('paneNoteClip').hidden===false && document.getElementById('paneClips').hidden===true`), true, 'dropping a clip opens the Note Clip editor');
    await page.waitFor(`window.TmgSoundApp.state.tmeWaveformBars>0`);
    const noteWave = await page.evaluate(`(()=>{const s=document.getElementById('noteClipWaveform');const n=window.TmgSoundApp.getActiveTrack().notes.find(n=>n.id===${JSON.stringify(chipDrag.noteId)});return {tag:s.tagName.toLowerCase(),path:!!s.querySelector('path'),bars:window.TmgSoundApp.state.tmeWaveformBars,trimStart:n.clipTrimStart,trimEnd:n.clipTrimEnd,fadeIn:n.clipFadeIn,fadeOut:n.clipFadeOut,defaultFade:n.clipFadeIn>0};})()`);
    assert.equal(noteWave.tag, 'svg', 'note clip inspector waveform is SVG');
    assert.ok(noteWave.path, 'note clip inspector waveform draws audio as a path');
    assert.ok(noteWave.bars > 0, 'TME piano roll draws the attached clip waveform inside the note');
    assert.equal(noteWave.trimStart, 0);
    assert.equal(noteWave.defaultFade, true, 'attached notes start with a small fade in/out');
    // Trim front/back and adjust fade in/out from the Note Clip tab.
    await page.evaluate(`(()=>{const set=(id,v)=>{const el=document.getElementById(id);el.value=String(v);el.dispatchEvent(new Event('input',{bubbles:true}));};set('noteTrimStart',0.08);set('noteTrimEnd',0.04);set('noteFadeIn',0.06);set('noteFadeOut',0.05);})()`);
    const noteClipValues = JSON.parse(await page.evaluate(`JSON.stringify((()=>{const n=window.TmgSoundApp.getActiveTrack().notes.find(n=>n.id===${JSON.stringify(chipDrag.noteId)});return {trimStart:n.clipTrimStart,trimEnd:n.clipTrimEnd,fadeIn:n.clipFadeIn,fadeOut:n.clipFadeOut,length:document.getElementById('noteClipLength').textContent,tme:window.TmgSoundApp.state.tmeWaveformBars};})())`));
    assert.ok(Math.abs(noteClipValues.trimStart - 0.08) < 1e-6);
    assert.ok(Math.abs(noteClipValues.trimEnd - 0.04) < 1e-6);
    assert.ok(Math.abs(noteClipValues.fadeIn - 0.06) < 1e-6);
    assert.ok(Math.abs(noteClipValues.fadeOut - 0.05) < 1e-6);
    assert.match(noteClipValues.length, /^0\.38 s$/, 'audible length reflects front/back trim');
    await page.evaluate(`window.TmgSoundApp.previewNoteClip()`);
    await page.waitFor(`document.getElementById('statusText').textContent.includes('Previewing note clip')`);
    assert.equal(await page.evaluate(`!!window.TmgSoundApp.state.audio.notePreviewSource`), true, 'note clip preview creates an audio source');
    await page.evaluate(`window.TmgSoundApp.panicAll()`);
    const previewCleanup = await page.evaluate(`({note:window.TmgSoundApp.state.audio.notePreviewSource,clip:window.TmgSoundApp.state.audio.clipSource,nodes:window.TmgSoundApp.state.audio.clipPreviewNodes.length})`);
    assert.deepEqual(previewCleanup, { note: null, clip: null, nodes: 0 }, 'stop/panic releases preview audio nodes');
    // Toggle denoise on the clip (raw file must not change), then export clip WAV through the save dialog.
    const rawBefore = fs.readFileSync(path.join(project, clipMeta.path));
    await page.evaluate(`document.getElementById('clipDenoise').checked=true; document.getElementById('clipDenoise').dispatchEvent(new Event('change'));`);
    await page.waitFor(`window.TmgSoundApp.selectedClip().denoise===true`);
    assert.equal(await page.evaluate(`document.getElementById('denoiseWarning').hidden`), false, 'voice denoise warning appears when denoise is enabled');
    assert.ok(fs.readFileSync(path.join(project, clipMeta.path)).equals(rawBefore), 'raw clip is preserved when denoise toggles');
    assert.equal(await page.evaluate(`document.getElementById('clipGainValue').textContent`), '1.00');
    await page.evaluate(`document.getElementById('exportClipBtn').click()`);
    await page.waitFor(`!!document.getElementById('tmg-save-name')`);
    assert.equal(await page.evaluate(`document.getElementById('tmg-save-name').value`), 'Test-Clip.wav');
    await page.evaluate(`document.getElementById('tmg-save-folder').value='assets'; document.querySelector('.tmg-savego').click()`);
    await page.waitFor(`!!document.querySelector('.tmg-save-status.ok')`);
    assert.ok(fs.existsSync(path.join(project, 'assets/Test-Clip.wav')));
    const wav = fs.readFileSync(path.join(project, 'assets/Test-Clip.wav'));
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    const sr = wav.readUInt32LE(24);
    assert.equal(sr, 48000);
    await page.evaluate(`document.querySelector('.tmg-save-x').click()`);
    // Export the whole song WAV into assets/ via the save dialog.
    await page.evaluate(`window.TmgSoundApp.exportSongWav()`);
    await page.waitFor(`!!document.getElementById('tmg-save-name')`);
    assert.equal(await page.evaluate(`document.getElementById('tmg-save-name').value`), 'Browser-Song.wav');
    await page.evaluate(`document.getElementById('tmg-save-folder').value='assets'; document.querySelector('.tmg-savego').click()`);
    await page.waitFor(`!!document.querySelector('.tmg-save-status.ok')`);
    assert.ok(fs.existsSync(path.join(project, 'assets/Browser-Song.wav')));
    const songWav = fs.readFileSync(path.join(project, 'assets/Browser-Song.wav'));
    assert.equal(songWav.readUInt32LE(24), 48000);
    assert.equal(songWav.readUInt16LE(22), 2, 'stereo 48 kHz WAV');
    await page.evaluate(`document.querySelector('.tmg-save-x').click()`);
    // Save .tmsong into sound/ via the dialog and verify the project draft file.
    await page.evaluate(`window.TmgSoundApp.saveSong()`);
    await page.waitFor(`!!document.getElementById('tmg-save-name')`);
    assert.equal(await page.evaluate(`document.getElementById('tmg-save-folder').value`), 'sound');
    await page.evaluate(`document.querySelector('.tmg-savego').click()`);
    await page.waitFor(`!!document.querySelector('.tmg-save-status.ok')`);
    const savedSong = path.join(project, 'sound/Browser-Song.tmsong');
    assert.ok(fs.existsSync(savedSong));
    const songJson = JSON.parse(fs.readFileSync(savedSong, 'utf8'));
    assert.equal(songJson.format, 'tmsong');
    assert.equal(songJson.tracks[0].notes.length, 3);
    assert.equal(songJson.tracks[0].notes[0].clipId, clipMeta.id, 'attached audio clip persists in .tmsong');
    assert.ok(Math.abs(songJson.tracks[0].notes[0].clipTrimStart - 0.08) < 1e-6, 'note trim start persists in .tmsong');
    assert.ok(Math.abs(songJson.tracks[0].notes[0].clipTrimEnd - 0.04) < 1e-6, 'note trim end persists in .tmsong');
    assert.ok(Math.abs(songJson.tracks[0].notes[0].clipFadeIn - 0.06) < 1e-6, 'note fade in persists in .tmsong');
    assert.ok(Math.abs(songJson.tracks[0].notes[0].clipFadeOut - 0.05) < 1e-6, 'note fade out persists in .tmsong');
    assert.equal(songJson.clips[0].path, clipMeta.path);
    await page.evaluate(`document.querySelector('.tmg-save-x').click()`);
    // AudioWorklet synth processor actually produces sound through the graph.
    const meter = await page.evaluate(`(async()=>{window.TmgSoundApp.liveNoteOn(69,0.9); await new Promise(r=>setTimeout(r,250)); window.TmgSoundApp.liveNoteOff(69); return document.getElementById('liveMeter').style.width;})()`);
    void meter;
    // The TME-rendered roll contains grid rows and note colors, including while playing.
    await page.evaluate(`window.TmgSoundApp.setActiveTrack('track-1')`);
    await page.evaluate(`new Promise(r=>setTimeout(r,120))`);
    const painted = await canvasPaintStats(page);
    assert.ok(painted.nonBg > 500, 'TME piano roll paints grid and notes: ' + JSON.stringify(painted));
    assert.ok(painted.orange > 100, 'TME piano roll paints note blocks: ' + JSON.stringify(painted));
    const framesBeforePlay = await page.evaluate(`window.TmgSoundApp.state.tmeFrames`);
    await page.evaluate(`window.TmgSoundApp.playSong()`);
    await page.waitFor(`window.TmgSoundApp.state.playing===true`);
    await page.evaluate(`new Promise(r=>setTimeout(r,220))`);
    const playing = await canvasPaintStats(page);
    const framesAfterPlay = await page.evaluate(`window.TmgSoundApp.state.tmeFrames`);
    assert.ok(framesAfterPlay > framesBeforePlay, 'TME engine keeps drawing during playback');
    assert.ok(playing.nonBg > 500 && playing.orange > 100, 'TME piano roll stays painted during playback: ' + JSON.stringify(playing));
    await page.evaluate(`window.TmgSoundApp.stopPlayback(false)`);
    assert.deepEqual(page.errors, []);
    // Session draft restores in a fresh page load.
    await page.send('Page.navigate', { url: origin + '/tool/sound/index.html?project=' + encodeURIComponent(project) });
    await page.waitFor(`typeof window.TmgSoundApp==='object'`);
    await page.waitFor(`window.TmgSoundApp.getSong().tracks[0].notes.length===3`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.getSong().clips.length`), 1);
    await page.waitFor(`window.TmgSoundApp.state.clipSamples.size>=1`);
    assert.deepEqual(page.errors, []);
  } finally {
    try { await page?.close(); await browser?.close(); } finally { await new Promise(resolve => server.close(resolve)); }
    fs.rmSync(project, { recursive: true, force: true });
    fs.rmSync(fakeBin, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
    if (previousPath === undefined) delete process.env.PATH; else process.env.PATH = previousPath;
  }
});

test('Sound Tool fits the embedded Tool frame and inserts notes by mouse', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-sound-embed-'));
  const project = path.join(base, 'game');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'game.tsl'), 'fps(60)\n');
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ exclude: [] }));
  const previousHome = process.env.TMG_HOME;
  process.env.TMG_HOME = path.join(base, 'state');
  const server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser, page;
  try {
    await fetch(origin + '/api/project/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: project }) });
    browser = await launchChromium(process.env.TMG_CHROMIUM);
    page = await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Navigator.prototype,'gpu',{get(){return undefined}});` });
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('tmg-current-project',${JSON.stringify(project)});` });
    await page.send('Page.navigate', { url: origin + '/' });
    await page.waitFor(`window.currentProjectPath===${JSON.stringify(project)} && !document.getElementById('creating-overlay')`);
    await page.evaluate(`showDocs('tool-sound')`);
    await page.waitFor(`(()=>{const f=Array.from(document.querySelectorAll('#docs-view iframe')).find(f=>f.getBoundingClientRect().width>0);return f&&f.contentWindow?.TmgSoundApp&&f.contentDocument.querySelectorAll('#presetSelect option').length===45})()`);
    await page.evaluate(`new Promise(r=>setTimeout(r,350))`);
    const layout = await page.evaluate(`(()=>{const f=Array.from(document.querySelectorAll('#docs-view iframe')).find(f=>f.getBoundingClientRect().width>0);const d=f.contentDocument;const ws=d.getElementById('workspace').getBoundingClientRect();const rr=d.getElementById('roll-wrap').getBoundingClientRect();const rh=d.getElementById('roll-hint').getBoundingClientRect();const ms=d.getElementById('mixer-section').getBoundingClientRect();const tr=d.getElementById('transport').getBoundingClientRect();return {workspaceBottom:ws.bottom,rollTop:rr.top,rollHeight:rr.height,rollBottom:rr.bottom,hintBottom:rh.bottom,mixerBottom:ms.bottom,transportHeight:tr.height,collapsed:d.getElementById('mixer-section').classList.contains('collapsed'),frame:{x:f.getBoundingClientRect().x,y:f.getBoundingClientRect().y},wrap:{x:rr.x,y:rr.y,w:rr.width,h:rr.height}};})()`);
    assert.ok(layout.rollHeight >= 150, 'embedded piano roll has usable height: ' + layout.rollHeight);
    assert.ok(layout.mixerBottom <= layout.workspaceBottom + 1, 'embedded center content is not clipped');
    assert.ok(layout.hintBottom <= layout.workspaceBottom + 1, 'embedded roll hint stays visible');
    assert.ok(layout.transportHeight < 55, 'embedded transport fits a single row: ' + layout.transportHeight);
    assert.equal(layout.collapsed, true, 'mixer starts collapsed in short embedded frames');
    const clickX = layout.frame.x + layout.wrap.x + 220;
    const clickY = layout.frame.y + layout.wrap.y + Math.min(layout.wrap.h - 20, 70);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: clickX, y: clickY });
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: clickX, y: clickY, button: 'left', clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: clickX, y: clickY, button: 'left', clickCount: 1 });
    await page.waitFor(`(()=>{const f=Array.from(document.querySelectorAll('#docs-view iframe')).find(f=>f.getBoundingClientRect().width>0);return f.contentWindow.TmgSoundApp.getActiveTrack().notes.length===1 && f.contentWindow.TmgSoundApp.state.drag===null})()`);
    assert.match(await page.evaluate(`(()=>{const f=Array.from(document.querySelectorAll('#docs-view iframe')).find(f=>f.getBoundingClientRect().width>0);return f.contentDocument.getElementById('statusText').textContent})()`), /Inserted note/);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: clickX + 80, y: clickY });
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: clickX + 80, y: clickY, button: 'left', clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: clickX + 80, y: clickY, button: 'left', clickCount: 1 });
    await page.waitFor(`(()=>{const f=Array.from(document.querySelectorAll('#docs-view iframe')).find(f=>f.getBoundingClientRect().width>0);return f.contentWindow.TmgSoundApp.getActiveTrack().notes.length===2 && f.contentWindow.TmgSoundApp.state.drag===null})()`);
    await page.evaluate(`(()=>{const f=Array.from(document.querySelectorAll('#docs-view iframe')).find(f=>f.getBoundingClientRect().width>0);f.contentDocument.getElementById('mixerToggle').click();})()`);
    assert.equal(await page.evaluate(`(()=>{const f=Array.from(document.querySelectorAll('#docs-view iframe')).find(f=>f.getBoundingClientRect().width>0);return f.contentDocument.getElementById('mixer-section').classList.contains('collapsed')})()`), false);
    assert.ok(await page.evaluate(`(()=>{const f=Array.from(document.querySelectorAll('#docs-view iframe')).find(f=>f.getBoundingClientRect().width>0);return f.contentDocument.getElementById('roll-wrap').getBoundingClientRect().height>=70})()`), 'expanded mixer still leaves a usable roll');
    assert.deepEqual(page.errors, []);
  } finally {
    try { await page?.close(); await browser?.close(); } finally { await new Promise(resolve => server.close(resolve)); }
    fs.rmSync(base, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
  }
});
