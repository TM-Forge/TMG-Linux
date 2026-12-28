'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { test } = require('node:test');
const root = path.resolve(__dirname, '..');
const { handleRequest } = require(path.join(root, 'server/router'));
const { renderMarkdown } = require(path.join(root, 'server/markdown-docs'));
const api = require(path.join(root, 'api.json'));

test('markdown renderer handles headings, tables, lists, code and inline formatting', () => {
  const html = renderMarkdown('# Title\n\n## Section\n\n- **bold** item\n  - nested `code`\n\n| A | B |\n| --- | --- |\n| 1 | [x](https://example.com) |\n\n```js\nconst a = 1 < 2;\n```\n');
  assert.match(html, /<h2>Title<\/h2>/);
  assert.match(html, /<h2>Section<\/h2>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<code>code<\/code>/);
  assert.match(html, /<table>[\s\S]*<th>A<\/th>[\s\S]*<a href="https:\/\/example.com">x<\/a>/);
  assert.match(html, /<div class="code-block">const a = 1 &lt; 2;<\/div>/);
});

test('View menu exposes Sound Tool Docs but not Input plan', () => {
  const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.match(index, /data-action="docs-sound"[^>]*data-docs="sound"[^>]*>Sound Tool Docs</);
  assert.doesNotMatch(index, /docs-input-plan|input-plan|Input &amp; Collision Plan/);
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /sound: 'Sound Tool Docs'/);
  assert.doesNotMatch(app, /'input-plan'|Input & Collision Plan/);
});

test('docs route serves Sound Tool markdown and TME docs/API include hitbox/checkhit', async () => {
  const server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const soundRes = await fetch(origin + '/docs/sound.json');
    assert.equal(soundRes.status, 200);
    const sound = await soundRes.json();
    assert.match(sound.html, /<h2>Sound Tool<\/h2>/);
    assert.match(sound.html, /Note Clip/);
    const planRes = await fetch(origin + '/docs/input-plan.json');
    assert.equal(planRes.status, 404, 'Input plan is not exposed as a View docs tab');
    const tmeDocs = JSON.parse(fs.readFileSync(path.join(root, 'public/docs/tme.json'), 'utf8'));
    assert.match(tmeDocs.html, /hitbox\(x, y, boxX, boxY, boxWidth, boxHeight\)/);
    assert.match(tmeDocs.html, /checkhit\(ax, ay, aw, ah, bx, by, bw, bh\)/);
    assert.ok(api.items.some(i => i.name === 'hitbox' && i.signature.includes('boxWidth')));
    assert.ok(api.items.some(i => i.name === 'checkhit' && i.parameters.length === 8));
    assert.ok(!api.items.some(i => i.name === 'hitTest' || i.name === 'checkCollision'));
    const tmeApi = JSON.parse(fs.readFileSync(path.join(root, 'TME/api.json'), 'utf8'));
    assert.ok(tmeApi.items.some(i => i.name === 'hitbox'));
    assert.ok(tmeApi.items.some(i => i.name === 'checkhit'));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('TME ships only the WebAssembly host runtime and retains input/audio cleanup', () => {
  const tmeDir = path.join(root, 'TME/tme/src/temf');
  assert.deepEqual(fs.readdirSync(tmeDir).filter(name => name.endsWith('.js')), ['runtime.js']);
  for (const removed of ['runtime-webgl.js', 'runtime-webgpu.js', 'backup.js']) {
    assert.equal(fs.existsSync(path.join(tmeDir, removed)), false, removed + ' should be removed');
  }
  for (const removed of ['compact-runtime.js', 'compact-javascript.js', 'compact-shaders.js']) {
    assert.equal(fs.existsSync(path.join(root, 'TME/tme/src/build', removed)), false, removed + ' should be removed');
  }
  const source = fs.readFileSync(path.join(tmeDir, 'runtime.js'), 'utf8');
  assert.match(source, /function hitbox\(x, y, boxX, boxY, boxWidth, boxHeight\)/);
  assert.match(source, /function checkhit\(ax, ay, aw, ah, bx, by, bw, bh\)/);
  assert.match(source, /window\.hitbox = hitbox;/);
  assert.match(source, /window\.checkhit = checkhit;/);
  assert.doesNotMatch(source, /window\.hitTest|window\.checkCollision/);
  assert.match(source, /releaseBgm\(\)/);
  assert.match(source, /node\.release = \(\) =>/);
  assert.match(source, /releaseIfUnused\(path\)/);
  assert.match(source, /WebAssembly\.instantiate/);
  assert.match(source, /WebAssembly\.Module\.customSections/);
  assert.equal(fs.existsSync(path.join(root, 'TME/tme/templates/web/temf.wasm')), true, 'wasm template present');
  const build = fs.readFileSync(path.join(root, 'TME/tme/src/build/build.js'), 'utf8');
  assert.match(build, /buildGameWasm/);
  assert.doesNotMatch(build, /invokeTSL|compactRuntime|TSL_CLI/);
  const generator = fs.readFileSync(path.join(root, 'TSL/src/generator.js'), 'utf8');
  assert.match(generator, /__tmgReleaseThreads/);
  assert.match(generator, /pagehide/);
});
