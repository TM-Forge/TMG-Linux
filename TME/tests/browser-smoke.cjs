'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { launchChromium } = require('./chromium.cjs');
const { buildProject } = require('../tme/src/build/build');

function makeTone() {
  const frames = 2205;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(22050, 24); wav.writeUInt32LE(44100, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) wav.writeInt16LE(Math.round(Math.sin(i * 440 * 2 * Math.PI / 22050) * 1000), 44 + i * 2);
  return wav;
}

function makeImage() {
  const { deflateSync } = require('node:zlib');
  function chunk(type, data) {
    const name = Buffer.from(type), body = Buffer.concat([name, data]); let crc = 0xffffffff;
    for (const value of body) { crc ^= value; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
    const result = Buffer.alloc(data.length + 12); result.writeUInt32BE(data.length); body.copy(result, 4);
    result.writeUInt32BE((crc ^ 0xffffffff) >>> 0, result.length - 4); return result;
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(2, 0); header.writeUInt32BE(2, 4); header[8] = 8; header[9] = 6;
  const row = Buffer.from([0, 255, 0, 0, 255, 255, 0, 0, 255]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat([row, row]))), chunk('IEND', Buffer.alloc(0))]);
}

test('built TSL projects execute in WebAssembly and handle image, audio, keyboard, mouse and touch', async t => {
  const executable = process.env.TME_CHROMIUM;
  if (!executable) { t.skip('Set TME_CHROMIUM to a Chromium executable (Node 22+ required).'); return; }
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tme-browser-test-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ exclude: [] }));
  fs.writeFileSync(path.join(project, 'img.png'), makeImage());
  fs.writeFileSync(path.join(project, 'tone.wav'), makeTone());
  fs.writeFileSync(path.join(project, 'game.tsl'), [
    'set frames = 0',
    'set x = 0',
    'set playing = false',
    'set zero = 0',
    'set txt = "5"',
    'set bad = 0 / 0',
    'set neg = 0 - 1',
    'function update(dt):',
    '  frames = frames + 1',
    '  if frames == 1:',
    '    preload(["img.png", "tone.wav"])',
    '  if checkpreload() and playing == false:',
    '    playing = true',
    '    print("PRELOAD_OK")',
    '    audio.play("tone.wav", "bgm", true)',
    '  if key("space"):',
    '    x = x + 1',
    '  if mouse.down(0):',
    '    x = x + 1',
    '  if touch.down(0):',
    '    x = x + 1',
    '  print("STATE", frames, x, playing, key("space"), mouse.down(0), touch.down(0))',
    '  if frames == 3:',
    '    print("HIT", hitbox(5, 5, 0, 0, 10, 10), hitbox(10, 5, 0, 0, 10, 10), hitbox(5, 10, 0, 0, 10, 10), hitbox(5, 5, 0, 0, zero, 10), hitbox(txt, 5, 0, 0, 10, 10), hitbox(bad, 5, 0, 0, 10, 10))',
    '    print("CHECK", checkhit(0, 0, 10, 10, 9, 9, 10, 10), checkhit(0, 0, 10, 10, 10, 0, 10, 10), checkhit(0, 0, 10, 10, 0, 10, 10, 10), checkhit(0, 0, zero, 10, 0, 0, 10, 10), checkhit(0, 0, 10, 10, txt, 0, 10, 10), checkhit(0, 0, 10, 10, neg, neg, 10, 10))',
    'function draw():',
    '  image("img.png", 0, 0)',
    '  rect(x, 60, 24, 24, "#0000ff")',
    'setGame({update: update, draw: draw})',
    'fps(60)',
    '',
  ].join('\n'));
  await buildProject(project);
  const dist = path.join(project, 'dist');
  assert.deepEqual(fs.readdirSync(dist).sort(), ['_font', 'game.wasm', 'img.png', 'index.html', 'style.css', 'temf.js', 'tone.wav']);
  assert.equal(fs.existsSync(path.join(dist, 'game.js')), false);
  assert.equal(fs.existsSync(path.join(dist, 'temf-webgl.js')), false);
  assert.equal(fs.existsSync(path.join(dist, 'temf-webgpu.js')), false);
  const wasm = fs.readFileSync(path.join(dist, 'game.wasm'));
  assert.equal(WebAssembly.validate(wasm), true);
  const mod = new WebAssembly.Module(wasm);
  assert.equal(WebAssembly.Module.customSections(mod, 'tslb').length, 1);
  assert.equal(WebAssembly.Module.customSections(mod, 'font').length, 1);

  const requests = [];
  const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.wasm': 'application/wasm', '.png': 'image/png', '.wav': 'audio/wav' };
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    const name = req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]).slice(1);
    const full = path.resolve(dist, name);
    if (!full.startsWith(dist + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) { res.writeHead(404).end(); return; }
    res.setHeader('Content-Type', mime[path.extname(full)] || 'application/octet-stream');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'");
    res.end(fs.readFileSync(full));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await launchChromium(executable);
    const page = await browser.page();
    try {
      const init = () => {
        globalThis.__prints = [];
        globalThis.__printText = '';
        globalThis.__TEMF_ON_PRINT__ = (text) => {
          globalThis.__printText += text;
          for (const line of text.split(/\r?\n/)) if (line.trim()) globalThis.__prints.push(line.trim());
        };
        globalThis.testAudio = false;
        const NativeAudioContext = globalThis.AudioContext;
        globalThis.AudioContext = class extends NativeAudioContext {
          createBufferSource() {
            const source = super.createBufferSource();
            const start = source.start.bind(source);
            source.start = (...args) => { globalThis.testAudio = true; return start(...args); };
            return source;
          }
        };
      };
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + init.toString() + ')()' });
      await page.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
      await page.waitFor('window.TEMF && window.TEMF.mode === "wasm" && window.TEMF.wasm && globalThis.__printText.includes("PRELOAD_OK") && globalThis.testAudio');
      await page.waitFor('window.TEMF.wasm.tmr_web_target_fps() === 60');
      const stateExpr = `(()=>{const p=globalThis.__printText.trim().split('\\n').filter(l=>l.startsWith('STATE ')).pop(); if(!p) return null; const a=p.trim().split(/\\s+/); return {frames:+a[1],x:+a[2],playing:a[3]==='true',key:a[4]==='true',mouse:a[5]==='true',touch:a[6]==='true'};})()`;
      await page.waitFor(`${stateExpr} && (${stateExpr}).frames >= 5`);
      let state = await page.evaluate(stateExpr);
      assert.equal(state.playing, true);
      assert.equal(await page.evaluate(`(()=>{const p=globalThis.__printText.trim().split('\\n').find(l=>l.startsWith('HIT ')); return p?p.trim().split(/\\s+/).slice(1):null;})()`).then(v => v && v.join(',')), 'true,false,false,false,false,false');
      assert.equal(await page.evaluate(`(()=>{const p=globalThis.__printText.trim().split('\\n').find(l=>l.startsWith('CHECK ')); return p?p.trim().split(/\\s+/).slice(1):null;})()`).then(v => v && v.join(',')), 'true,false,false,false,false,true');

      const beforeX = state.x;
      await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
      await page.waitFor(`${stateExpr} && (${stateExpr}).key`);
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
      await page.waitFor(`${stateExpr} && !(${stateExpr}).key`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 50, y: 50 });
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 50, y: 50, button: 'left', clickCount: 1 });
      await page.waitFor(`${stateExpr} && (${stateExpr}).mouse`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 50, y: 50, button: 'left', clickCount: 1 });
      await page.waitFor(`${stateExpr} && !(${stateExpr}).mouse`);
      await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 70, y: 70, id: 1 }] });
      await page.waitFor(`${stateExpr} && (${stateExpr}).touch`);
      await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitFor(`${stateExpr} && !(${stateExpr}).touch`);
      state = await page.evaluate(stateExpr);
      assert.ok(state.x > beforeX, 'input events moved the wasm game state');

      const canvas = await page.evaluate(`(()=>{const c=document.getElementById('game');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let blue=0;for(let i=0;i<d.length;i+=4){if(d[i+2]>200&&d[i]<40&&d[i+1]<40)blue++;}return {w:c.width,h:c.height,cw:c.clientWidth,ch:c.clientHeight,blue};})()`);
      assert.equal(canvas.w, canvas.cw);
      assert.equal(canvas.h, canvas.ch);
      assert.ok(canvas.blue > 0, 'canvas renders the wasm draw commands');

      // Built-in tool mode also exposes hitbox/checkhit and the same geometry rules.
      assert.equal(await page.evaluate('typeof window.TEMF.ctx'), 'object');
      assert.deepEqual(page.errors, []);
      assert.ok(requests.includes('/game.wasm'));
      assert.ok(requests.includes('/temf.js'));
      assert.ok(requests.includes('/img.png'));
      assert.ok(requests.includes('/tone.wav'));
      assert.equal(requests.some(url => /temf-webgl|temf-webgpu|game\.js/.test(url)), false);
    } finally { await page.close(); }
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});

function makeTallSprite() {
  const { deflateSync } = require('node:zlib');
  function chunk(type, data) {
    const name = Buffer.from(type), body = Buffer.concat([name, data]); let crc = 0xffffffff;
    for (const value of body) { crc ^= value; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
    const result = Buffer.alloc(data.length + 12); result.writeUInt32BE(data.length); body.copy(result, 4);
    result.writeUInt32BE((crc ^ 0xffffffff) >>> 0, result.length - 4); return result;
  }
  const w = 64, h = 128;
  const header = Buffer.alloc(13); header.writeUInt32BE(w, 0); header.writeUInt32BE(h, 4); header[8] = 8; header[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const o = row + 1 + x * 4;
      if (y < 64) { raw[o] = 255; raw[o + 1] = 0; raw[o + 2] = 0; raw[o + 3] = 255; }
      else { raw[o] = 0; raw[o + 1] = 255; raw[o + 2] = 0; raw[o + 3] = 255; }
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('image() draws cropped spritesheet frames at the cropped width and height without vertical squashing', async t => {
  const executable = process.env.TME_CHROMIUM;
  if (!executable) { t.skip('Set TME_CHROMIUM to a Chromium executable (Node 22+ required).'); return; }
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tme-image-crop-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ exclude: [] }));
  fs.writeFileSync(path.join(project, 'tall.png'), makeTallSprite());
  fs.writeFileSync(path.join(project, 'game.tsl'), [
    'function update(dt):',
    '  pass',
    'function draw():',
    '  rect(0, 0, getCanvasSize().width, getCanvasSize().height, "#000000")',
    '  image("tall.png", 10, 10)',
    '  image("tall.png", 100, 10, 0, 1, 1, 0, 0, 64, 64)',
    '  image("tall.png", 200, 10, 0, 1, 1, 0, 64, 64, 128)',
    '  image("tall.png", 280, 10, 0, 0.5, 1, 0, 0, 64, 64)',
    'setGame({update: update, draw: draw})',
    'fps(60)',
    '',
  ].join('\n'));
  await buildProject(project);
  const dist = path.join(project, 'dist');
  const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.wasm': 'application/wasm', '.png': 'image/png' };
  const server = http.createServer((req, res) => {
    const name = req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]).slice(1);
    const full = path.resolve(dist, name);
    if (!full.startsWith(dist + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) { res.writeHead(404).end(); return; }
    res.setHeader('Content-Type', mime[path.extname(full)] || 'application/octet-stream');
    res.end(fs.readFileSync(full));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await launchChromium(executable);
    const page = await browser.page();
    try {
      await page.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
      await page.waitFor('window.TEMF && window.TEMF.mode === "wasm" && window.TEMF.images.has("tall.png")');
      await new Promise(resolve => setTimeout(resolve, 300));
      const boxes = await page.evaluate(`(()=>{
        const c=document.getElementById('game');const ctx=c.getContext('2d');const d=ctx.getImageData(0,0,c.width,c.height).data;
        function box(x0,x1){let minX=1e9,minY=1e9,maxX=-1,maxY=-1,n=0,r=0,g=0,b=0;for(let y=0;y<c.height;y++)for(let x=x0;x<x1;x++){const o=(y*c.width+x)*4;const rr=d[o],gg=d[o+1],bb=d[o+2];if(rr>8||gg>8||bb>8){n++;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);r+=rr;g+=gg;b+=bb;}}return n?{n,w:maxX-minX+1,h:maxY-minY+1,x:minX,y:minY,r:Math.round(r/n),g:Math.round(g/n),b:Math.round(b/n)}:null;}
        return {full:box(0,90),top:box(95,180),bottom:box(190,279),scaled:box(279,350)};
      })()`);
      assert.deepEqual({ w: boxes.full.w, h: boxes.full.h, x: boxes.full.x, y: boxes.full.y }, { w: 64, h: 128, x: 10, y: 10 });
      assert.deepEqual({ w: boxes.top.w, h: boxes.top.h, x: boxes.top.x, y: boxes.top.y }, { w: 64, h: 64, x: 100, y: 10 });
      assert.ok(boxes.top.r > 200 && boxes.top.g < 40, 'top frame is red');
      assert.deepEqual({ w: boxes.bottom.w, h: boxes.bottom.h, x: boxes.bottom.x, y: boxes.bottom.y }, { w: 64, h: 64, x: 200, y: 10 });
      assert.ok(boxes.bottom.g > 200 && boxes.bottom.r < 40, 'bottom frame is green');
      assert.deepEqual({ w: boxes.scaled.w, h: boxes.scaled.h, x: boxes.scaled.x, y: boxes.scaled.y }, { w: 32, h: 32, x: 296, y: 26 });
      assert.deepEqual(page.errors, []);
    } finally { await page.close(); }
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
