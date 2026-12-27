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

test('View menu exposes Sound Tool Docs and Input & Collision Plan entries', () => {
  const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.match(index, /data-action="docs-sound"[^>]*data-docs="sound"[^>]*>Sound Tool Docs</);
  assert.match(index, /data-action="docs-input-plan"[^>]*data-docs="input-plan"[^>]*>Input &amp; Collision Plan</);
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /sound: 'Sound Tool Docs'/);
  assert.match(app, /'input-plan': 'Input & Collision Plan'/);
  assert.match(app, /'sound', 'input-plan'/);
});

test('docs JSON routes serve rendered markdown and API items include hitTest/checkCollision', async () => {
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
    assert.equal(planRes.status, 200);
    const plan = await planRes.json();
    assert.match(plan.html, /hitTest\(x, y, boxX, boxY, boxWidth, boxHeight\)/);
    assert.match(plan.html, /checkCollision\(ax, ay, aw, ah, bx, by, bw, bh\)/);
    assert.ok(api.items.some(i => i.name === 'hitTest' && i.signature.includes('boxWidth')));
    assert.ok(api.items.some(i => i.name === 'checkCollision' && i.parameters.length === 8));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('runtime sources expose hitTest/checkCollision and release audio resources', () => {
  for (const name of ['runtime-webgl.js', 'runtime-webgpu.js']) {
    const source = fs.readFileSync(path.join(root, 'TME/tme/src/temf', name), 'utf8');
    assert.match(source, /function hitTest\(x, y, boxX, boxY, boxWidth, boxHeight\)/);
    assert.match(source, /function checkCollision\(ax, ay, aw, ah, bx, by, bw, bh\)/);
    assert.match(source, /window\.hitTest = hitTest;/);
    assert.match(source, /window\.checkCollision = checkCollision;/);
    assert.match(source, /_releaseBgm\(\)/);
    assert.match(source, /node\.release = \(\) =>/);
    assert.match(source, /_releaseAudioIfUnused\(path\)/);
  }
  const generator = fs.readFileSync(path.join(root, 'TSL/src/generator.js'), 'utf8');
  assert.match(generator, /__tmgReleaseThreads/);
  assert.match(generator, /pagehide/);
});
