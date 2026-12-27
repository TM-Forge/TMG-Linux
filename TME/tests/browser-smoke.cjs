'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { launchChromium } = require('./chromium.cjs');
const { packageRuntime } = require('../tme/src/build/build');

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
    const name=Buffer.from(type), body=Buffer.concat([name,data]); let crc=0xffffffff;
    for(const value of body){crc^=value;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
    const result=Buffer.alloc(data.length+12);result.writeUInt32BE(data.length);body.copy(result,4);
    result.writeUInt32BE((crc^0xffffffff)>>>0,result.length-4);return result;
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(2,0);header.writeUInt32BE(2,4);header[8]=8;header[9]=6;
  const row=Buffer.from([0,255,0,0,255,255,0,0,255]);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.concat([row,row]))),chunk('IEND',Buffer.alloc(0))]);
}

test('native compacted JavaScript renders WebGL/WebGPU and handles image, audio, keyboard, mouse and touch', async t => {
  const executable = process.env.TME_CHROMIUM;
  if (!executable) { t.skip('Set TME_CHROMIUM to a Chromium executable (Node 22+ required).'); return; }
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tme-browser-test-'));
  const dist = path.join(project, 'dist');
  fs.mkdirSync(dist);
  fs.writeFileSync(path.join(dist, 'index.html'), `<!doctype html>
    <link rel="icon" href="data:,"><canvas id="game" style="width:320px;height:200px"></canvas>
    <script type="module" src="./temf.js"></script>`);
  fs.writeFileSync(path.join(dist, 'game.js'), `
    let frames = 0, x = 0, playing = false, preloading = false;
    setGame({
      update(dt) {
        frames++;
        if (!preloading) { preloading = true; preload(['img.png', 'tone.wav']); }
        if (key('space') || mouse.down(0) || touch.down(0)) x += 1;
        if (checkpreload() && !playing) {
          playing = true;
          audio.play('tone.wav', 'bgm', true);
        }
        reportState({ frames, x, playing, key: key('space'), mouse: mouse.down(0),
          touch: touch.down(0), source: setGame.toString(),
          hitTest: [
            hitTest(5, 5, 0, 0, 10, 10),
            hitTest(10, 5, 0, 0, 10, 10),
            hitTest(5, 10, 0, 0, 10, 10),
            hitTest(5, 5, 0, 0, 0, 10),
            hitTest('5', 5, 0, 0, 10, 10),
            hitTest(NaN, 5, 0, 0, 10, 10)
          ],
          collision: [
            checkCollision(0, 0, 10, 10, 9, 9, 10, 10),
            checkCollision(0, 0,10, 10, 10, 0, 10, 10),
            checkCollision(0, 0, 10, 10, 0, 10, 10, 10),
            checkCollision(0, 0, 0, 10, 0, 0, 10, 10),
            checkCollision(0, 0, 10, 10, '1', 0, 10, 10),
            checkCollision(0, 0, 10, 10, -1, -1, 10, 10)
          ],
          hitFn: typeof window.hitTest, collisionFn: typeof window.checkCollision });
      },
      draw() { image('img.png', 0, 0); rect(x, 60, 24, 24, '#0000ff'); }
    });
  `);
  fs.writeFileSync(path.join(dist, 'img.png'), makeImage());
  fs.writeFileSync(path.join(dist, 'tone.wav'), makeTone());
  await packageRuntime(project);
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    const name = req.url === '/' ? 'index.html' : req.url.slice(1);
    if (!['index.html', 'temf.js', 'temf-webgl.js', 'temf-webgpu.js', 'game.js', 'img.png', 'tone.wav'].includes(name)) {
      res.writeHead(404).end(); return;
    }
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.wav': 'audio/wav' };
    res.setHeader('Content-Type', types[path.extname(name)] || 'application/octet-stream');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:");
    res.end(fs.readFileSync(path.join(dist, name)));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await launchChromium(executable);
    for (const backend of ['webgl', 'webgpu']) {
      const page = await browser.page();
      try {
        const init = ({ backend }) => {
          if (backend === 'webgl') Object.defineProperty(navigator, 'gpu', { value: undefined });
          globalThis.testState = null;
          globalThis.reportState = state => { globalThis.testState = state; };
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
          const getContext = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (type, ...args) {
            globalThis.testBackend = type;
            return getContext.call(this, type, ...args);
          };
        };
        await page.send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + init.toString() + ')(' + JSON.stringify({ backend }) + ')' });
        await page.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
        await page.waitFor('globalThis.testState?.frames >= 10 && globalThis.testAudio');
        assert.equal(await page.evaluate("testBackend === 'webgpu'"), backend === 'webgpu');
        assert.match(await page.evaluate('testState.source'), /TEMF\._game/);
        assert.deepEqual(await page.evaluate('testState.hitTest'), [true, false, false, false, false, false], backend + ': hitTest half-open/invalid results');
        assert.deepEqual(await page.evaluate('testState.collision'), [true, false, false, false, false, true], backend + ': checkCollision AABB results');
        assert.equal(await page.evaluate('testState.hitFn'), 'function');
        assert.equal(await page.evaluate('testState.collisionFn'), 'function');
        await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        await page.waitFor('testState.key && testState.x > 1');
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        await page.waitFor('!testState.key');
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 50, y: 50 });
        await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 50, y: 50, button: 'left', clickCount: 1 });
        await page.waitFor('testState.mouse');
        await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 50, y: 50, button: 'left', clickCount: 1 });
        await page.waitFor('!testState.mouse');
        await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 70, y: 70, id: 1 }] });
        await page.waitFor('testState.touch');
        await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitFor('!testState.touch');
        assert.deepEqual(await page.evaluate('[document.querySelector("canvas").width,document.querySelector("canvas").height]'), [320, 200]);
        assert.deepEqual(page.errors, [], backend + ': ' + page.errors.join('\n'));
        console.log(`${backend}: rendering, image, audio and all controls passed`);
      } finally { await page.close(); }
    }
    assert.ok(requests.includes('/game.js'));
    assert.ok(requests.includes('/temf-webgl.js'));
    assert.ok(requests.includes('/temf-webgpu.js'));
    assert.equal(requests.some(url => /\.wasm|quickjs/i.test(url)), false);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(project, { recursive: true, force: true });
  }
});
