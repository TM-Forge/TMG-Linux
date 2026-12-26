import { test, before, after } from 'node:test';
function ensureTestFont() {
  const dir = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../tme/templates/web/_font');
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, 'kanit.js'))) {
    fs.writeFileSync(path.join(dir, 'kanit.js'), 'export const TEMF_FONT = { size: 64, lineHeight: 97, baseline: 71, atlasWidth: 1, atlasHeight: 1, glyphs: {}, groups: {} };\n');
  }
  if (!fs.existsSync(path.join(dir, 'kanit.png'))) {
    fs.writeFileSync(path.join(dir, 'kanit.png'), Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
  }
}
ensureTestFont();

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { packageRuntime, validateProject, updateGameImports } = require('../tme/src/build/build');
const root = fileURLToPath(new URL('../', import.meta.url));
let project;

before(async () => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'tme-native-test-'));
  fs.writeFileSync(path.join(project, 'package.json'), '{"type":"module"}');
  const dist = path.join(project, 'dist');
  fs.mkdirSync(path.join(dist, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'lib/math.js'), `
    export let counter = 0;
    export function bump() { counter++; }
    export function add(a, b) { return a + b; }
  `);
  fs.writeFileSync(path.join(dist, 'lib/index.js'), `export * from './math.js';`);
  fs.writeFileSync(path.join(dist, 'lib/lazy.js'), `export const location = import.meta.url;`);
  fs.writeFileSync(path.join(dist, 'lib/cycle-a.js'), `
    import { b } from './cycle-b.js'; export const a = 2; export const total = () => a + b;
  `);
  fs.writeFileSync(path.join(dist, 'lib/cycle-b.js'), `
    import { a } from './cycle-a.js'; export const b = 3; export const first = () => a;
  `);
  fs.writeFileSync(path.join(dist, 'unused.mjs'), 'console.log("unused source");');
  fs.writeFileSync(path.join(dist, 'game.js'), `
    import { add, counter, bump } from './lib/index.js';
    import { total } from './lib/cycle-a.js';
    bump();
    const lazy = await import('./lib/lazy.js');
    fps(30);
    gameReady({ sum: add(20, 22), counter, cycle: total(), location: lazy.location,
      key: key('space'), runtime: typeof setGame, source: setGame.toString() });
  `);
  fs.writeFileSync(path.join(dist, 'game.js.map'), '{"sourcesContent":["secret source"]}');
  await packageRuntime(project);
});

after(() => fs.rmSync(project, { recursive: true, force: true }));

// Execute the emitted loader with the browser/Node native module loader.
const runLoader = `
  import assert from 'node:assert/strict';
  import { pathToFileURL } from 'node:url';
  const [filename, mode] = process.argv.slice(1);
  globalThis.fetch = () => { throw new Error('Loader fetched an external interpreter'); };
  // Source evaluation through a generated Blob must never be used.
  URL.createObjectURL = () => { throw new Error('JavaScript source Blob created'); };
  globalThis.document = { addEventListener() {} };
  globalThis.window = globalThis;
  globalThis.addEventListener = () => {};
  let adapterRequests = 0;
  const gpu = mode === 'gpu' ? { requestAdapter: async () => { adapterRequests++; return {}; } }
    : mode === 'null' ? { requestAdapter: async () => { adapterRequests++; return null; } }
    : mode === 'reject' ? { requestAdapter: async () => { adapterRequests++; throw new Error('No GPU'); } }
    : mode === 'throw' ? { requestAdapter() { adapterRequests++; throw new Error('No GPU'); } } : null;
  Object.defineProperty(globalThis, 'navigator', { value: gpu ? { gpu } : {} });
  let ready;
  const game = new Promise(resolve => { ready = resolve; });
  globalThis.gameReady = ready;
  {
    const timer = setTimeout(() => { throw new Error('Game did not finish loading'); }, 5000);
    try {
      await import(pathToFileURL(filename).href);
      const result = await game;
      assert.equal(result.sum, 42);
      assert.equal(result.counter, 1);
      assert.equal(result.cycle, 5);
      assert.equal(result.runtime, 'function');
      assert.equal(result.key, false);
      assert.match(result.source, /TEMF\._game/);
      assert.equal(result.location, new URL('./lib/lazy.js', pathToFileURL(filename)).href);
      assert.equal(adapterRequests, mode === 'webgl' ? 0 : 1);
    } finally { clearTimeout(timer); }
  }
`;

function executeLoader(filename, mode) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', runLoader, filename, mode], {
    encoding: 'utf8', timeout: 15000
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
}

test('packaging keeps native modules and removes the VM/encryption layer', () => {
  const dist=path.join(project,'dist');
  const loader=fs.readFileSync(path.join(dist,'temf.js'),'utf8');
  assert.match(loader,/Copyright \(C\) 2026 Time And Time Studio/);
  assert.match(loader,/import\(['"]\.\/temf-webgl\.js['"]\)/);
  assert.doesNotMatch(loader,/runBytecode|AES-GCM|WebAssembly|QuickJS|DecompressionStream/);
  for (const name of ['temf.js', 'temf-webgl.js', 'temf-webgpu.js']) {
    const runtime = fs.readFileSync(path.join(dist, name), 'utf8');
    assert.doesNotMatch(runtime.trimEnd(), /[\r\n\u2028\u2029]/, name + ' is a single line');
    assert.match(runtime, /^\/\* TEMF[^\r\n]* \| Copyright \(C\) 2026 Time And Time Studio \| Date: 20\/09\/2026 \*\//);
    assert.doesNotMatch(runtime, /Rendering:|Draw order matches|ANGLE_instanced_arrays extension/);
    assert.equal(runtime.match(/\/\*/g)?.length, 1, name + ' only retains the owner header');
  }
  for(const name of ['game.js','temf-webgl.js','temf-webgpu.js','unused.mjs','lib/math.js','lib/index.js','lib/lazy.js','lib/cycle-a.js','lib/cycle-b.js']){
    assert.ok(fs.existsSync(path.join(dist,name)),name);
  }
  assert.equal(fs.existsSync(path.join(dist,'game.js.map')),false);
  assert.equal(fs.existsSync(path.join(dist,'temf.wasm.gz')),false);
});

for (const mode of ['webgl', 'gpu', 'null', 'reject', 'throw']) {
  test(`native JavaScript runs recursive static/dynamic imports, live exports and game API (${mode})`, () => {
    executeLoader(path.join(project, 'dist', 'temf.js'), mode);
  });
}

test('projects require game.tsl and ignore legacy web files', () => {
  const isolated=fs.mkdtempSync(path.join(project,'html-'));
  fs.writeFileSync(path.join(isolated,'index.html'),'<canvas id="game"></canvas><script>window.ready=true;</script>');
  assert.throws(()=>validateProject(isolated), /game\.tsl/);
  fs.writeFileSync(path.join(isolated,'game.tsl'),'fps(60)');
  assert.doesNotThrow(()=>validateProject(isolated));
  assert.throws(()=>{
    fs.writeFileSync(path.join(isolated,'temf.tsl'),'fps(60)');
    validateProject(isolated);
  }, /conflicts/);
});

test('packaging leaves symbolic links untouched', async () => {
  const isolated=fs.mkdtempSync(path.join(project,'symlink-'));
  fs.mkdirSync(path.join(isolated,'dist'));
  const external=path.join(isolated,'external.js'),source='  let value = 42; // untouched\n';
  fs.writeFileSync(external,source);fs.symlinkSync(external,path.join(isolated,'dist/linked.js'));
  fs.writeFileSync(path.join(isolated,'dist/game.js'),'');
  await packageRuntime(isolated);
  assert.equal(fs.readFileSync(external,'utf8'),source);
});

test('build CLI compiles and copies local JS dependencies without installing packages', () => {
  const engine = path.join(project, 'engine');
  fs.cpSync(path.join(root, 'tme'), path.join(engine, 'tme'), { recursive: true });
  fs.writeFileSync(path.join(engine, 'package.json'), '{\"type\":\"module\"}');
  const compiler = path.join(project, 'TSL', 'src');
  fs.rmSync(path.join(project, 'TSL'), { recursive: true, force: true });
  fs.cpSync(path.join(root, '..', 'TSL', 'src'), compiler, { recursive: true });
  fs.writeFileSync(path.join(compiler, 'package.json'), '{"type":"commonjs"}');
  fs.writeFileSync(path.join(compiler, 'cli.js'), `
    const fs = require('node:fs');
    fs.writeFileSync(process.argv[process.argv.indexOf('-o') + 1], 'import { secret } from "./helper.js"; window.compiled = secret;');
  `);
  const game = path.join(project, 'sample game');
  fs.mkdirSync(path.join(game, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(game, 'game.tsl'), 'fps(60)');
  fs.writeFileSync(path.join(game, 'game.js'), 'throw new Error("stale compiled source");');
  fs.writeFileSync(path.join(game, 'helper.js'), 'export const secret = 42;');
  fs.writeFileSync(path.join(game, 'index.html'), '<canvas id="game"></canvas>');
  fs.writeFileSync(path.join(game, 'style.css'), 'body { margin: 0; }');
  fs.writeFileSync(path.join(game, 'assets/example.txt'), 'asset');
  const png = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(4)]);
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')]);
  fs.writeFileSync(path.join(game, 'assets/hero.png'), png);
  fs.writeFileSync(path.join(game, 'assets/hit.wav'), wav);
  fs.mkdirSync(path.join(game, 'sound/clips'), { recursive: true });
  fs.writeFileSync(path.join(game, 'sound/clips/raw.wav'), wav);
  fs.writeFileSync(path.join(game, 'sound/demo.tmsong'), '{"format":"tmsong","version":1}');
  const result = spawnSync(process.execPath, [path.join(engine, 'tme/bin/tme'), 'build', game], {
    encoding: 'utf8', timeout: 15000
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Build output verified/);
  assert.match(result.stderr, /Skipping legacy web file: helper\.js/);
  assert.match(result.stderr, /Skipping legacy web file: index\.html/);
  assert.deepEqual(fs.readdirSync(path.join(game, 'dist')).sort(), [
    '_font', 'assets', 'game.js', 'index.html', 'style.css', 'temf-webgl.js', 'temf-webgpu.js', 'temf.js'
  ]);
  assert.deepEqual(fs.readdirSync(path.join(game, 'dist/assets')).sort(), ['hero.png', 'hit.wav']);
  assert.equal(fs.existsSync(path.join(game, 'dist/sound')), false);
  assert.ok(fs.existsSync(path.join(game, 'sound/clips/raw.wav')));
  assert.ok(fs.existsSync(path.join(game, 'sound/demo.tmsong')));
  assert.deepEqual(fs.readdirSync(path.join(game, 'dist/assets')).includes('example.txt'), false);
  // legacy files stay on disk untouched
  assert.equal(fs.readFileSync(path.join(game, 'index.html'), 'utf8'), '<canvas id="game"></canvas>');
  assert.equal(fs.readFileSync(path.join(game, 'helper.js'), 'utf8'), 'export const secret = 42;');
  fs.writeFileSync(path.join(game, 'photo.jpg'), 'jpeg');
  fs.writeFileSync(path.join(game, 'game.tsl'), 'image("photo.jpg", 0, 0)');
  const bad = spawnSync(process.execPath, [path.join(engine, 'tme/bin/tme'), 'build', game], {
    encoding: 'utf8', timeout: 15000
  });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /image\(\) only supports/);
  fs.writeFileSync(path.join(game, 'game.tsl'), 'fps(60)');

  fs.writeFileSync(path.join(compiler,'cli.js'),'throw new Error("fixture compilation failure");');
  const failed = spawnSync(process.execPath, [path.join(engine, 'tme/bin/tme'), 'build', game], {
    encoding: 'utf8', timeout: 15000
  });
  assert.ifError(failed.error);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /fixture compilation failure/);
  assert.equal(fs.existsSync(path.join(game, 'dist')), false);
  assert.equal(fs.readFileSync(path.join(game, 'game.tsl'), 'utf8'), 'fps(60)');
});


test('additional TSL imports use native module caching and escaped relative paths', () => {
  const isolated=fs.mkdtempSync(path.join(project,'imports-'));
  fs.mkdirSync(path.join(isolated,'dist'));
  fs.writeFileSync(path.join(isolated,'dist/game.js'), '// import("./extra.js") inside a comment\n');
  const names=['game.tsl','extra.tsl',"nested/game.tsl","nested/a'b.tsl"];
  updateGameImports(isolated,names.map(name=>path.join(isolated,name)));
  const output=fs.readFileSync(path.join(isolated,'dist/game.js'),'utf8');
  for(const name of names.slice(1)) assert.ok(output.includes('import('+JSON.stringify('./'+name.slice(0,-4)+'.js')+');'));
  assert.equal(output.includes('import("./game.js")'),false);
});
