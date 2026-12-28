'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildProject, findTSLFiles } = require('../tme/src/build/build');
const { loadBuildConfig } = require('../tme/src/build/build-config');
const { initProject } = require('../tme/src/build/init');
const { parseTslb } = require('../../TSL/src/tslb.js');

function ensureTestFont() {
  const dir = path.resolve(__dirname, '../tme/templates/web/_font');
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, 'kanit.js'))) {
    fs.writeFileSync(path.join(dir, 'kanit.js'), 'export const TEMF_FONT = { size: 64, lineHeight: 97, baseline: 71, atlasWidth: 1, atlasHeight: 1, glyphs: {}, groups: {} };\n');
  }
  if (!fs.existsSync(path.join(dir, 'kanit.png'))) {
    fs.writeFileSync(path.join(dir, 'kanit.png'), Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
  }
}
ensureTestFont();

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tme-exclude-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, put(filename, text) { const file = path.join(root, filename); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); } };
}

function builtModules(distDir) {
  const wasm = fs.readFileSync(path.join(distDir, 'game.wasm'));
  assert.equal(WebAssembly.validate(wasm), true);
  const mod = new WebAssembly.Module(wasm);
  const tslb = WebAssembly.Module.customSections(mod, 'tslb');
  assert.equal(tslb.length, 1);
  return parseTslb(Buffer.from(tslb[0])).modules.map(m => m.name).sort();
}

test('new projects include an editable .tmeconfig without requiring it in existing projects', async t => {
  const { root } = fixture(t); await initProject(root);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.tmeconfig'))), { exclude: [] });
  fs.unlinkSync(path.join(root, '.tmeconfig')); assert.deepEqual(loadBuildConfig(root), { exclude: [] });
  assert.deepEqual(findTSLFiles(root).map(f => path.basename(f)), ['game.tsl']);
});

test('excluded subtrees skip compilation and asset copying, without prefix collisions', async t => {
  const png = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(8)]);
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(8)]);
  const { root, put } = fixture(t);
  const putBuf = (name, data) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
  put('game.tsl', 'fps(60)');
  put('included/extra.tsl', 'fps(30)'); put('art/source/broken.tsl', 'this cannot compile !!');
  put('art/source/deep/source.png', 'excluded'); putBuf('art/source-extra/keep.png', png);
  put('tools/readme.txt', 'excluded'); put('tools/deep/script.tsl', 'bad !!');
  putBuf('tools-extra/keep.png', png); put('TME/bad.tsl', 'bad'); put('TSL/bad.tsl', 'bad');
  putBuf('art/texture.wav', wav);
  put('.tmeconfig', JSON.stringify({ exclude: ['art\\source/', './tools'] }));
  assert.deepEqual(findTSLFiles(root).map(file => path.relative(root, file)).sort(), ['game.tsl', 'included/extra.tsl']);
  await buildProject(root);
  for (const name of ['art/source','tools','TME','TSL','.tmeconfig']) assert.equal(fs.existsSync(path.join(root,'dist',name)),false,name);
  for (const name of ['art/source-extra/keep.png','art/texture.wav','tools-extra/keep.png','_font/kanit.png','temf.js','game.wasm','index.html','style.css']) {
    assert.equal(fs.existsSync(path.join(root,'dist',name)),true,name);
  }
  for (const name of ['game.js','temf-webgl.js','temf-webgpu.js','temf.wasm.gz','included/extra.js']) {
    assert.equal(fs.existsSync(path.join(root, 'dist', name)), false, name);
  }
  assert.deepEqual(builtModules(path.join(root, 'dist')), ['game.tsl', 'included/extra.tsl']);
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
  const png = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(8)]);
  const { root, put } = fixture(t);
  const putBuf = (name, data) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
  put('game.tsl', 'fps(60)');
  put('unused.tsl', 'invalid excluded source !!'); put('lib/unused.tsl', 'invalid excluded source !!');
  put('lib/keep.tsl', 'fps(30)'); put('notes.txt', 'private notes'); put('notes.txt.backup', 'keep');
  put('art/draft.png', 'skip'); putBuf('art/draft.png.backup', png); putBuf('other/draft.png', png);
  put('.tmeconfig', JSON.stringify({ exclude: ['unused.tsl', 'lib/unused.tsl', 'notes.txt', 'art/draft.png'] }));
  assert.deepEqual(findTSLFiles(root).map(file => path.relative(root,file)).sort(), ['game.tsl','lib/keep.tsl']);
  await buildProject(root);
  for(const name of ['unused.js','lib/unused.js','notes.txt','art/draft.png']) assert.equal(fs.existsSync(path.join(root,'dist',name)),false,name);
  for(const name of ['temf.js','game.wasm','other/draft.png','index.html','style.css']) assert.equal(fs.existsSync(path.join(root,'dist',name)),true,name);
  for(const name of ['notes.txt.backup','art/draft.png.backup']) assert.equal(fs.existsSync(path.join(root,'dist',name)),false,name);
  assert.deepEqual(builtModules(path.join(root, 'dist')), ['game.tsl', 'lib/keep.tsl']);
  assert.equal(fs.readFileSync(path.join(root,'notes.txt'),'utf8'),'private notes');
});
