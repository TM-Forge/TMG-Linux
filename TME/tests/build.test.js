import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const { buildProject, validateProject, verifyBuildOutput, REQUIRED_DIST_FILES } = require('../tme/src/build/build');
const { buildGameWasm, parseFontJs, encodeFontTable } = require('../tme/src/build/wasm-bundle');
const { parseTslb, compileSources } = require(path.join(root, '..', 'TSL', 'src', 'tslb.js'));

function ensureTestFont() {
  const dir = path.resolve(root, 'tme/templates/web/_font');
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, 'kanit.js'))) {
    fs.writeFileSync(path.join(dir, 'kanit.js'), 'export const TEMF_FONT = { size: 64, lineHeight: 97, baseline: 71, atlasWidth: 1, atlasHeight: 1, glyphs: {}, groups: {} };\n');
  }
  if (!fs.existsSync(path.join(dir, 'kanit.png'))) {
    fs.writeFileSync(path.join(dir, 'kanit.png'), Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
  }
}
ensureTestFont();

function makeProject(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tme-wasm-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFile(dir, rel, data) {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, data);
  return full;
}

const PNG = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(16)]);
const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(16)]);

test('WebAssembly bundle embeds compiled TSLB bytecode and font table as custom sections', () => {
  const compiled = compileSources({ 'game.tsl': 'fps(60)\nfunction draw():\n  rect(0, 0, 10, 10, "#ff0000")\n' });
  const template = fs.readFileSync(path.join(root, 'tme/templates/web/temf.wasm'));
  const fontJs = 'export const TEMF_FONT = ' + JSON.stringify({
    size: 64, lineHeight: 97, baseline: 71, atlasWidth: 64, atlasHeight: 64,
    glyphs: { 65: [0, 0, 10, 12, 1, 2] },
    groups: { A: [[65, 12.5, 0, 0]] },
  }) + ';\n';
  const wasm = buildGameWasm({ templateBuffer: template, tslbBuffer: compiled.buffer, fontJsText: fontJs });
  assert.equal(WebAssembly.validate(wasm), true, 'generated wasm is valid');
  const mod = new WebAssembly.Module(wasm);
  const tslb = WebAssembly.Module.customSections(mod, 'tslb');
  const font = WebAssembly.Module.customSections(mod, 'font');
  assert.equal(tslb.length, 1);
  assert.equal(Buffer.compare(Buffer.from(tslb[0]), compiled.buffer), 0);
  assert.equal(font.length, 1);
  const fontBuf = Buffer.from(font[0]);
  assert.equal(fontBuf.toString('ascii', 0, 4), 'TFNT');
  assert.equal(fontBuf.readUInt32LE(4), 64);
  assert.equal(fontBuf.readUInt32LE(8), 97);
  const exports = WebAssembly.Module.exports(mod).map(e => e.name);
  for (const name of ['memory', 'tmr_web_init', 'tmr_web_update', 'tmr_web_draw', 'tmr_web_vm_step', 'tmr_web_key_event', 'tmr_web_audio_state']) {
    assert.ok(exports.includes(name), 'wasm exports ' + name);
  }
  const imports = WebAssembly.Module.imports(mod).map(i => i.module + '.' + i.name);
  for (const name of ['env.js_rect', 'env.js_image', 'env.js_glyph', 'env.js_audio_play', 'env.js_preload']) {
    assert.ok(imports.includes(name), 'wasm imports ' + name);
  }
  assert.deepEqual(REQUIRED_DIST_FILES.slice().sort(), ['game.wasm', 'index.html', 'style.css', 'temf.js']);
});

test('font table encoder round-trips the baked Kanit metadata', () => {
  const table = parseFontJs('export const TEMF_FONT = {"size":64,"atlasWidth":8,"atlasHeight":8,"glyphs":{"1":[1,2,3,4,5,6]},"groups":{"ก":[ [1, 10.5, 0, 1] ]}};');
  const bin = encodeFontTable(table);
  assert.equal(bin.toString('ascii', 0, 4), 'TFNT');
  assert.equal(bin.readUInt32LE(4), 64);
  const glyphCount = bin.readUInt32LE(28);
  assert.equal(glyphCount, 1);
  assert.equal(bin.readUInt32LE(32), 1);
});

test('build CLI compiles TSL to a self-contained WebAssembly game bundle', t => {
  const project = makeProject(t);
  writeFile(project, 'game.tsl', [
    'function update(dt):',
    '  pass',
    'function draw():',
    '  rect(0, 0, 10, 10, "#ff8c00")',
    'setGame({update: update, draw: draw})',
    'print(double(21))',
    '',
  ].join('\n'));
  writeFile(project, 'helper.tsl', 'public function double(x):\n  return x * 2\n');
  writeFile(project, '.tmeconfig', JSON.stringify({ exclude: ['notes.txt'] }));
  writeFile(project, 'assets/hero.png', PNG);
  writeFile(project, 'assets/hit.wav', WAV);
  writeFile(project, 'sound/clips/raw.wav', WAV);
  writeFile(project, 'sound/demo.tmsong', '{"format":"tmsong","version":1}');
  writeFile(project, 'notes.txt', 'private');
  writeFile(project, 'game.js', 'throw new Error("stale compiled source");');
  writeFile(project, 'index.html', '<canvas id="game"></canvas>');
  writeFile(project, 'style.css', 'body { margin: 0; }');
  const result = spawnSync(process.execPath, [path.join(root, 'tme/bin/tme'), 'build', project], {
    encoding: 'utf8', timeout: 30000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Build output verified/);
  assert.match(result.stdout, /WebAssembly runtime/);
  assert.match(result.stderr, /Skipping legacy web file: helper\.js|game\.js|index\.html/);
  const dist = path.join(project, 'dist');
  assert.deepEqual(fs.readdirSync(dist).sort(), [
    '_font', 'assets', 'game.wasm', 'index.html', 'style.css', 'temf.js',
  ]);
  assert.deepEqual(fs.readdirSync(path.join(dist, '_font')).sort(), ['OFL.txt', 'kanit.png']);
  assert.deepEqual(fs.readdirSync(path.join(dist, 'assets')).sort(), ['hero.png', 'hit.wav']);
  assert.equal(fs.existsSync(path.join(dist, 'game.js')), false);
  assert.equal(fs.existsSync(path.join(dist, 'temf-webgl.js')), false);
  assert.equal(fs.existsSync(path.join(dist, 'temf-webgpu.js')), false);
  assert.equal(fs.existsSync(path.join(dist, 'sound')), false);
  assert.equal(fs.existsSync(path.join(dist, 'notes.txt')), false);
  assert.ok(fs.existsSync(path.join(project, 'sound/clips/raw.wav')));
  assert.ok(fs.existsSync(path.join(project, 'sound/demo.tmsong')));
  assert.equal(fs.readFileSync(path.join(project, 'index.html'), 'utf8'), '<canvas id="game"></canvas>');

  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  assert.match(html, /<script type="module" src="\.\/temf\.js" data-game="\.\/game\.wasm"><\/script>/);
  assert.doesNotMatch(html, /<script>/);
  const host = fs.readFileSync(path.join(dist, 'temf.js'), 'utf8');
  assert.match(host, /WebAssembly\.instantiate/);
  assert.match(host, /WebAssembly\.Module\.customSections/);
  assert.doesNotMatch(host, /runtime-webgl|runtime-webgpu|webgl2?|webgpu/i);

  const wasmBytes = fs.readFileSync(path.join(dist, 'game.wasm'));
  assert.equal(WebAssembly.validate(wasmBytes), true);
  const mod = new WebAssembly.Module(wasmBytes);
  const tslb = WebAssembly.Module.customSections(mod, 'tslb');
  assert.equal(tslb.length, 1);
  const parsed = parseTslb(Buffer.from(tslb[0]));
  assert.ok(parsed.functions.some(f => f.name === 'update'));
  assert.ok(parsed.functions.some(f => f.name === 'draw'));
  assert.ok(parsed.functions.some(f => f.name === 'double'), 'public helper module compiled into the same TSLB');
  assert.equal(WebAssembly.Module.customSections(mod, 'font').length, 1);

  // Unsupported assets fail and are not copied into the valid previous build.
  writeFile(project, 'game.tsl', 'image("photo.jpg", 0, 0)\n');
  writeFile(project, 'photo.jpg', 'jpeg');
  const bad = spawnSync(process.execPath, [path.join(root, 'tme/bin/tme'), 'build', project], {
    encoding: 'utf8', timeout: 30000,
  });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /image\(\) only supports/);
  assert.equal(fs.existsSync(path.join(dist, 'photo.jpg')), false);
});

test('build fails cleanly on invalid TSL and keeps source files untouched', async t => {
  const project = makeProject(t);
  writeFile(project, 'game.tsl', 'fps(60)\n');
  writeFile(project, '.tmeconfig', JSON.stringify({ exclude: [] }));
  writeFile(project, 'dist/stale.txt', 'old');
  writeFile(project, 'game.tsl', 'function broken(:\n');
  await assert.rejects(() => buildProject(project), /validation failed/);
  assert.equal(fs.readFileSync(path.join(project, 'game.tsl'), 'utf8'), 'function broken(:\n');
  assert.equal(fs.existsSync(path.join(project, 'dist/stale.txt')), true, 'pre-validation failures leave the previous build intact');
});

test('projects require game.tsl and reject reserved runtime output names', t => {
  const isolated = makeProject(t);
  writeFile(isolated, 'index.html', '<canvas id="game"></canvas>');
  assert.throws(() => validateProject(isolated), /game\.tsl/);
  writeFile(isolated, 'game.tsl', 'fps(60)');
  assert.doesNotThrow(() => validateProject(isolated));
  for (const name of ['temf.tsl', 'temf-webgpu.tsl', 'temf-webgl.tsl']) {
    writeFile(isolated, name, 'fps(60)');
    assert.throws(() => validateProject(isolated), /conflicts/);
    fs.rmSync(path.join(isolated, name));
  }
});

test('verifyBuildOutput rejects old JavaScript runtime files and unexpected files', t => {
  const project = makeProject(t);
  const dist = path.join(project, 'dist');
  fs.mkdirSync(path.join(dist, '_font'), { recursive: true });
  for (const name of REQUIRED_DIST_FILES) fs.writeFileSync(path.join(dist, name), 'x');
  fs.writeFileSync(path.join(dist, '_font', 'kanit.png'), 'x');
  assert.doesNotThrow(() => verifyBuildOutput(project));
  fs.writeFileSync(path.join(dist, 'temf-webgl.js'), 'old');
  assert.throws(() => verifyBuildOutput(project), /Unexpected build output/);
  fs.rmSync(path.join(dist, 'temf-webgl.js'));
  fs.writeFileSync(path.join(dist, 'game.js'), 'old');
  assert.throws(() => verifyBuildOutput(project), /Unexpected build output/);
  fs.rmSync(path.join(dist, 'game.js'));
  fs.writeFileSync(path.join(dist, '_font', 'kanit.js'), 'old');
  assert.throws(() => verifyBuildOutput(project), /Unexpected build output/);
});
