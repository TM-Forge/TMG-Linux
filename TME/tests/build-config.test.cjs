'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildProject, findTSLFiles } = require('../tme/src/build/build');
const { loadBuildConfig } = require('../tme/src/build/build-config');
const { initProject } = require('../tme/src/build/init');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tme-exclude-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, put(filename, text) { const file = path.join(root, filename); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); } };
}
test('new projects include an editable .tmeconfig without requiring it in existing projects', async t => {
  const { root } = fixture(t); await initProject(root);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.tmeconfig'))), { exclude: [] });
  fs.unlinkSync(path.join(root, '.tmeconfig')); assert.deepEqual(loadBuildConfig(root), { exclude: [] });
  assert.deepEqual(findTSLFiles(root).map(f => path.basename(f)), ['game.tsl']);
});
test('excluded subtrees skip compilation, automatic imports, and asset copying, without prefix collisions', async t => {
  const { root, put } = fixture(t);
  put('index.html', '<canvas id="game"></canvas>'); put('style.css', 'body{margin:0}'); put('game.tsl', 'fps(60)');
  put('included/extra.tsl', 'fps(30)'); put('art/source/broken.tsl', 'this cannot compile !!');
  put('art/source/deep/source.png', 'excluded'); put('art/source-extra/keep.txt', 'keep');
  put('tools/readme.txt', 'excluded'); put('tools/deep/script.tsl', 'bad !!');
  put('tools-extra/keep.txt', 'keep sibling'); put('TME/bad.tsl', 'bad'); put('TSL/bad.tsl', 'bad');
  put('art/texture.txt', 'keep art');
  put('.tmeconfig', JSON.stringify({ exclude: ['art\\source/', './tools'] }));
  assert.deepEqual(findTSLFiles(root).map(file => path.relative(root, file)).sort(), ['game.tsl', 'included/extra.tsl']);
  await buildProject(root);
  for (const name of ['art/source','tools','TME','TSL','.tmeconfig']) assert.equal(fs.existsSync(path.join(root,'dist',name)),false,name);
  for (const name of ['art/source-extra/keep.txt','art/texture.txt','tools-extra/keep.txt','included/extra.js','temf.js']) assert.equal(fs.existsSync(path.join(root,'dist',name)),true,name);
  const js = fs.readFileSync(path.join(root,'dist/game.js'),'utf8');
  assert.match(js,/included\/extra\.js/); assert.doesNotMatch(js,/broken|tools\//);
  for (const name of ['game.js', 'included/extra.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, 'dist', name), 'utf8').trimEnd(), /[\r\n\u2028\u2029]/, name);
  }
  assert.equal(fs.readFileSync(path.join(root,'art/source/deep/source.png'),'utf8'),'excluded');
});
test('invalid configuration fails before clearing the previous build', async t => {
  const { root, put } = fixture(t); put('index.html','<canvas id="game"></canvas>'); put('game.tsl','fps(60)'); put('dist/keep.txt','previous build');
  for (const value of ['not JSON', 'null', '[]', '{"exclude":"tools"}', '{"exclude":[42]}', '{"exclude":["../outside"]}', '{"exclude":["/tmp"]}', '{"exclude":["."]}', '{"exclude":["tools/**"]}']) {
    put('.tmeconfig', value); await assert.rejects(() => buildProject(root), /tmeconfig/);
    assert.equal(fs.readFileSync(path.join(root,'dist/keep.txt'),'utf8'),'previous build');
  }
});

test('individual source and asset files are excluded at root or nested paths without excluding siblings', async t => {
  const { root, put } = fixture(t);
  put('index.html', '<canvas id="game"></canvas>'); put('style.css', 'body{margin:0}'); put('game.tsl', 'fps(60)');
  put('unused.tsl', 'invalid excluded source !!'); put('lib/unused.tsl', 'invalid excluded source !!');
  put('lib/keep.tsl', 'fps(30)'); put('notes.txt', 'private notes'); put('notes.txt.backup', 'keep');
  put('art/draft.png', 'skip'); put('art/draft.png.backup', 'keep'); put('other/draft.png', 'keep');
  put('.tmeconfig', JSON.stringify({ exclude: ['unused.tsl', 'lib/unused.tsl', 'notes.txt', 'art/draft.png', 'style.css'] }));
  assert.deepEqual(findTSLFiles(root).map(file => path.relative(root,file)).sort(), ['game.tsl','lib/keep.tsl']);
  await buildProject(root);
  for(const name of ['unused.js','lib/unused.js','notes.txt','art/draft.png','style.css']) assert.equal(fs.existsSync(path.join(root,'dist',name)),false,name);
  for(const name of ['game.js','lib/keep.js','notes.txt.backup','art/draft.png.backup','other/draft.png','index.html']) assert.equal(fs.existsSync(path.join(root,'dist',name)),true,name);
  assert.doesNotMatch(fs.readFileSync(path.join(root,'dist/game.js'),'utf8'),/unused/);
  assert.equal(fs.readFileSync(path.join(root,'notes.txt'),'utf8'),'private notes');
});
