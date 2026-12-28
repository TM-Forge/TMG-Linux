// Owner: Time And Time Studio
// Native export, TMPK packing, PNG/WAV/ADPCM/font and single-file runtime tests.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync, spawnSync } = require('node:child_process');

const { exportNative, loadNativeConfig } = require('../server/native/export');
const { compileSources, compileProject } = require('../server/native/tslb');
const tmpk = require('../server/native/tmpk');
const { encodeFontTable, decodeFontTable, parseFontJs } = require('../server/native/tmpk');
const { compressLz, decompressLz } = require('../server/native/lz');
const { decodePng } = require('../server/native/png');
const { parseWav, encodeAdpcm, decodeAdpcm } = require('../server/native/adpcm');
const { encodePng, resizeSquareRgba, iconPngAtSize, ANDROID_DENSITIES, WINDOWS_ICON_SIZES } = require('../server/native/icon');
const pe = require('../server/native/pe');

const FONT_DIR = path.join(__dirname, '..', 'TME', 'tme', 'templates', 'web', '_font');
const RUNTIME_DIR = process.env.TMR_RUNTIME_DIR || '';
const LINUX_RUNTIME_BIN = process.env.TMR_LINUX_BIN || (RUNTIME_DIR ? path.join(RUNTIME_DIR, 'tmr-linux') : '');
const WINDOWS_RUNTIME_BIN = process.env.TMR_WINDOWS_BIN || (RUNTIME_DIR ? path.join(RUNTIME_DIR, 'tmr-windows.exe') : '');
const WINDOWS_SETUP_BIN = process.env.TMR_WINDOWS_SETUP_BIN || (WINDOWS_RUNTIME_BIN ? path.join(path.dirname(WINDOWS_RUNTIME_BIN), 'tmr-windows-setup.exe') : '');
const LINUX_SETUP_BIN = process.env.TMR_LINUX_SETUP_BIN || (RUNTIME_DIR ? path.join(RUNTIME_DIR, 'tmr-linux-setup') : '');

function makePng(width, height, rgba) {
  // Minimal RGBA8 PNG writer for test fixtures.
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return (c ^ 0xffffffff) >>> 0;
  }
  function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeWav({ sampleRate = 44100, channels = 2, frames = 2205, freq = 440 } = {}) {
  const data = Buffer.alloc(frames * channels * 2);
  for (let i = 0; i < frames; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * 12000);
    for (let ch = 0; ch < channels; ch++) data.writeInt16LE(sample, (i * channels + ch) * 2);
  }
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0); fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(sampleRate, 4); fmt.writeUInt32LE(sampleRate * channels * 2, 8);
  fmt.writeUInt16LE(channels * 2, 12); fmt.writeUInt16LE(16, 14);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8, 'ascii');
  function chunk(id, body) {
    const h = Buffer.alloc(8); h.write(id, 0, 'ascii'); h.writeUInt32LE(body.length, 4);
    return Buffer.concat([h, body, body.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  }
  return Buffer.concat([header, chunk('fmt ', fmt), chunk('data', data)]);
}

function makeFakePe(size = 0x600) {
  const buf = Buffer.alloc(size);
  buf.write('MZ', 0, 'ascii');
  buf.writeUInt32LE(0x80, 0x3c);
  buf.write('PE\0\0', 0x80, 'ascii');
  const coff = 0x84;
  buf.writeUInt16LE(0x8664, coff);
  buf.writeUInt16LE(1, coff + 2);
  buf.writeUInt16LE(0xf0, coff + 16);
  buf.writeUInt16LE(0x0022, coff + 18);
  const opt = coff + 20;
  buf.writeUInt16LE(0x20b, opt);
  buf.writeUInt32LE(0x1000, opt + 32);
  buf.writeUInt32LE(0x200, opt + 36);
  buf.writeUInt32LE(0x2000, opt + 56);
  buf.writeUInt32LE(0x200, opt + 60);
  buf.writeUInt32LE(16, opt + 108);
  const sec = opt + 0xf0;
  buf.write('.text\0\0\0', sec, 'ascii');
  buf.writeUInt32LE(0x200, sec + 8);
  buf.writeUInt32LE(0x1000, sec + 12);
  buf.writeUInt32LE(0x200, sec + 16);
  buf.writeUInt32LE(0x200, sec + 20);
  buf.writeUInt32LE(0x60000020, sec + 36);
  return buf;
}

function makeProject(extraFiles = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-native-test-'));
  fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({
    exclude: [],
    native: { title: 'Native Demo', appId: 'com.example.nativedemo', width: 640, height: 480, orientation: 'landscape', versionName: '1.2.3', versionCode: 7 },
  }));
  fs.writeFileSync(path.join(dir, 'game.tsl'), [
    'function update(dt):',
    '  pass',
    'function draw():',
    '  rect(10, 10, 120, 60, "#ff8c00")',
    '  text("Native ไทย", 10, 100, 32, "#ffffff")',
    '  print(textWidth("Native ไทย", 32))',
    'setGame({update: update, draw: draw})',
    'fps(60)',
    '',
  ].join('\n'));
  for (const [rel, data] of Object.entries(extraFiles)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, data);
  }
  if (!Object.prototype.hasOwnProperty.call(extraFiles, 'icon.png')) {
    fs.writeFileSync(path.join(dir, 'icon.png'), makePng(8, 8, Buffer.alloc(8 * 8 * 4, 255)));
  }
  return dir;
}

function makeFakeSetupTemplate(base = Buffer.from('ELFTEST-SETUP\0\0\0')) {
  const aligned = (base.length + 7) & ~7;
  const pack = Buffer.from('FAKE-SETUP-UI-PACK');
  const footer = Buffer.alloc(24);
  footer.write('TMRPK1\0\0', 0, 'latin1');
  footer.writeBigUInt64LE(BigInt(aligned), 8);
  footer.writeBigUInt64LE(BigInt(pack.length), 16);
  return Buffer.concat([base, Buffer.alloc(aligned - base.length), pack, footer]);
}

function extractSetupPackage(file) {
  const buf = fs.readFileSync(file);
  const footer = buf.subarray(buf.length - 48);
  assert.equal(footer.subarray(0, 8).toString('ascii'), 'TMRSU001');
  const payloadOffset = Number(footer.readBigUInt64LE(8));
  const payloadSize = Number(footer.readBigUInt64LE(16));
  const configOffset = Number(footer.readBigUInt64LE(24));
  const configSize = Number(footer.readBigUInt64LE(32));
  assert.ok(payloadOffset + payloadSize <= buf.length);
  assert.ok(configOffset + configSize <= buf.length);
  return {
    buf,
    payload: buf.subarray(payloadOffset, payloadOffset + payloadSize),
    config: buf.subarray(configOffset, configOffset + configSize).toString('utf8'),
  };
}

function extractPackFromExecutable(file) {
  const buf = fs.readFileSync(file);
  const footer = buf.subarray(buf.length - 24);
  assert.equal(footer.subarray(0, 8).toString('latin1'), 'TMRPK1\0\0');
  const offset = Number(footer.readBigUInt64LE(8));
  const size = Number(footer.readBigUInt64LE(16));
  assert.ok(offset + size + 24 <= buf.length);
  return buf.subarray(offset, offset + size);
}

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS:', name); }
  catch (err) { console.error('FAIL:', name); console.error(err.stack || err); process.exit(1); }
}

test('PNG decoder handles RGBA8 and the baked font atlas', () => {
  const rgba = Buffer.alloc(4 * 4 * 4, 0x80);
  for (let i = 0; i < 4 * 4; i++) rgba[i * 4 + 3] = 255;
  const png = makePng(4, 4, rgba);
  const decoded = decodePng(png);
  assert.equal(decoded.width, 4);
  assert.equal(decoded.height, 4);
  assert.ok(decoded.data.equals(rgba));
  const fontDecoded = decodePng(fs.readFileSync(path.join(FONT_DIR, 'kanit.png')));
  assert.equal(fontDecoded.width, 1024);
  assert.equal(fontDecoded.height, 1024);
  assert.ok(fontDecoded.data.some((v, i) => (i % 4 === 3) && v > 0));
});

test('LZ compressor round-trips binary data', () => {
  const samples = [Buffer.from('hello hello hello world'), Buffer.alloc(4096, 7), Buffer.from([1, 2, 3])];
  for (const input of samples) {
    const packed = compressLz(input);
    assert.ok(decompressLz(packed, input.length).equals(input));
  }
});

test('WAV parser and IMA ADPCM round-trip', () => {
  const wavBuffer = makeWav({ frames: 1024 });
  const wav = parseWav(wavBuffer);
  assert.equal(wav.sampleRate, 44100);
  assert.equal(wav.channels, 2);
  assert.equal(wav.frames, 1024);
  const adpcm = encodeAdpcm(wav);
  const decoded = decodeAdpcm(adpcm.data, adpcm.channels, adpcm.frames);
  assert.equal(decoded.length, 2048);
  let maxError = 0;
  for (let i = 0; i < 200; i++) maxError = Math.max(maxError, Math.abs(decoded[i] - wav.pcm[i]));
  assert.ok(maxError < 1500, 'ADPCM error too large: ' + maxError);
  for (const [bits, tag] of [[8, 1], [24, 1], [32, 1], [32, 3]]) {
    const data = Buffer.alloc(64);
    if (tag === 3) for (let i = 0; i < 16; i++) data.writeFloatLE(0.25, i * 4);
    const fmt = Buffer.alloc(16);
    fmt.writeUInt16LE(tag, 0); fmt.writeUInt16LE(1, 2); fmt.writeUInt32LE(48000, 4);
    fmt.writeUInt32LE(48000 * bits / 8, 8); fmt.writeUInt16LE(bits / 8, 12); fmt.writeUInt16LE(bits, 14);
    const h = Buffer.alloc(12); h.write('RIFF', 0); h.writeUInt32LE(4 + 24 + 8 + data.length, 4); h.write('WAVE', 8);
    const body = Buffer.concat([h, Buffer.from('fmt '), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(16); return b; })(), fmt,
      Buffer.from('data'), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(data.length); return b; })(), data]);
    const parsed = parseWav(body);
    assert.ok(parsed.frames > 0);
  }
});

test('font table binary round-trips', () => {
  const text = fs.readFileSync(path.join(FONT_DIR, 'kanit.js'), 'utf8');
  const table = parseFontJs(text);
  const bin = encodeFontTable(table);
  const decoded = decodeFontTable(bin);
  assert.equal(decoded.size, table.size);
  assert.equal(Object.keys(decoded.groups).length, Object.keys(table.groups).length);
  assert.deepEqual(decoded.glyphs['1'], table.glyphs['1']);
});

test('packGame embeds TSLB, font, PNG, WAV and runtime config', () => {
  const dir = makeProject({
    'assets/hero.png': makePng(2, 2, Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255])),
    'sfx/hit.wav': makeWav({ frames: 500 }),
    'sound/clips/raw.wav': makeWav({ frames: 300 }),
    'sound/demo.tmsong': '{"format":"tmsong","version":1}',
  });
  try {
    const compiled = compileProject(dir);
    const pack = tmpk.packGame({
      projectDir: dir, tslbBuffer: compiled.buffer, fontDir: FONT_DIR,
      config: { title: 'Native Demo', width: 640, height: 480, orientation: 'landscape' },
    });
    const parsed = tmpk.readTmpk(pack);
    const paths = parsed.entries.map(e => e.path).sort();
    assert.ok(paths.includes('game.tslb'));
    assert.ok(paths.includes('_font/kanit.png'));
    assert.ok(paths.includes('_font/kanit.bin'));
    assert.ok(paths.includes('assets/hero.png'));
    assert.ok(paths.includes('sfx/hit.wav'));
    assert.ok(paths.includes('runtime.cfg'));
    assert.ok(!paths.includes('sound/clips/raw.wav'));
    assert.ok(!paths.includes('sound/demo.tmsong'));
    const png = parsed.entries.find(e => e.path === 'assets/hero.png');
    assert.equal(png.width, 2); assert.equal(png.height, 2);
    assert.deepEqual([...png.data.subarray(0, 8)], [255, 0, 0, 255, 0, 255, 0, 255]);
    const wavEntry = parsed.entries.find(e => e.path === 'sfx/hit.wav');
    assert.equal(wavEntry.type, tmpk.TYPE.WAV);
    assert.equal(wavEntry.width, 44100);
    assert.equal(wavEntry.height, 2);
    assert.equal(wavEntry.aux, 500);
    const tslbEntry = parsed.entries.find(e => e.path === 'game.tslb');
    assert.ok(tslbEntry.data.equals(compiled.buffer));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('native config validation rejects bad values', () => {
  const dir = makeProject();
  try {
    fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({ native: { orientation: 'sideways' } }));
    assert.throws(() => loadNativeConfig(dir), /orientation/);
    fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({ native: { appId: 'not valid' } }));
    assert.throws(() => loadNativeConfig(dir), /appId/);
    fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({ native: { icon: 'missing.png' } }));
    assert.throws(() => loadNativeConfig(dir), /icon/);
    fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({ native: { width: 0 } }));
    assert.throws(() => loadNativeConfig(dir), /width/);
    fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({ native: { title: 'Okay', width: 800, height: 600 } }));
    const cfg = loadNativeConfig(dir);
    assert.equal(cfg.title, 'Okay');
    assert.equal(cfg.width, 800);
    assert.equal(cfg.appId, 'com.tmgstudio.okay');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('native export writes single-file Linux and Windows executables with pack footer', () => {
  const dir = makeProject();
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-rt-'));
  try {
    fs.writeFileSync(path.join(runtimeDir, 'tmr-linux'), Buffer.from('ELFTEST-BINARY\0\0\0'));
    fs.writeFileSync(path.join(runtimeDir, 'tmr-linux-setup'), makeFakeSetupTemplate());
    fs.writeFileSync(path.join(runtimeDir, 'tmr-windows.exe'), makeFakePe());
    fs.writeFileSync(path.join(runtimeDir, 'tmr-windows-setup.exe'), makeFakeSetupTemplate(makeFakePe()));
    const linux = exportNative(dir, 'linux', { runtimeDir, fontDir: FONT_DIR });
    const win = exportNative(dir, 'windows', { runtimeDir, fontDir: FONT_DIR, config: {} });
    assert.equal(path.basename(linux.directory), linux.name + '-linux-native');
    assert.equal(path.basename(win.directory), win.name + '-windows-native');
    assert.equal(linux.name, 'Native-Demo');
    assert.ok(linux.executable.endsWith(linux.name));
    assert.ok(fs.existsSync(path.join(linux.directory, linux.name + '-setup')), 'linux setup exists');
    assert.ok((fs.statSync(path.join(linux.directory, linux.name + '-setup')).mode & 0o111) !== 0, 'linux setup is executable');
    assert.ok(win.executable.endsWith('.exe'));
    assert.ok((fs.statSync(linux.executable).mode & 0o111) !== 0);
    const linuxBuf = fs.readFileSync(linux.executable);
    assert.ok(linuxBuf.subarray(0, 8).equals(Buffer.from('ELFTEST-')));
    const pack = extractPackFromExecutable(linux.executable);
    const parsed = tmpk.readTmpk(pack);
    assert.ok(parsed.entries.some(e => e.path === 'game.tslb'));
    assert.equal(parsed.entries.find(e => e.path === 'runtime.cfg').data.toString('utf8'), 'title=Native Demo\nwidth=640\nheight=480\norientation=landscape\nappId=com.example.nativedemo\nicon=icon.png\n');
    const winPack = extractPackFromExecutable(win.executable);
    assert.ok(tmpk.readTmpk(winPack).entries.some(e => e.type === tmpk.TYPE.FONT));
    assert.throws(() => exportNative(dir, 'macos', { runtimeDir, fontDir: FONT_DIR }), /Unsupported native export platform/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(runtimeDir, { recursive: true, force: true }); }
});

test('native export rejects projects with strict TSL errors', () => {
  const dir = makeProject();
  try {
    fs.writeFileSync(path.join(dir, 'game.tsl'), 'set x = -5\n');
    assert.throws(() => exportNative(dir, 'linux', { runtimeDir: os.tmpdir(), fontDir: FONT_DIR }), /Unary minus/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

if (fs.existsSync(LINUX_RUNTIME_BIN)) {
  test('exported Linux executable runs from a single file and draws text/image/audio', () => {
    const dir = makeProject({
      'assets/hero.png': makePng(4, 4, Buffer.alloc(64, 255)),
      'sfx/hit.wav': makeWav({ frames: 1500 }),
    });
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-rt-real-'));
    try {
      fs.copyFileSync(LINUX_RUNTIME_BIN, path.join(runtimeDir, 'tmr-linux'));
      fs.chmodSync(path.join(runtimeDir, 'tmr-linux'), 0o755);
      if (fs.existsSync(LINUX_SETUP_BIN)) {
        fs.copyFileSync(LINUX_SETUP_BIN, path.join(runtimeDir, 'tmr-linux-setup'));
        fs.chmodSync(path.join(runtimeDir, 'tmr-linux-setup'), 0o755);
      }
      fs.writeFileSync(path.join(dir, 'game.tsl'), [
        'function update(dt):',
        '  pass',
        'function draw():',
        '  rect(10, 10, 120, 60, "#ff8c00")',
        '  image("assets/hero.png", 20, 90)',
        '  text("Native ไทย", 10, 140, 32, "#ffffff")',
        '  audio.volume = 0.5',
        '  audio.sfxVolume = 0.7',
        '  audio.bgmVolume = 0.6',
        '  audio.play("sfx/hit.wav", "sfx")',
        '  audio.pause()',
        '  audio.resume()',
        '  audio.stop("sfx/hit.wav")',
        '  audio.mutedSfx = false',
        '  audio.mutedBgm = false',
        '  preload(["assets/hero.png", "sfx/hit.wav"])',
        '  print(checkpreload(), preloadfailed())',
        '  unload("sfx/hit.wav")',
        '  print(textWidth("Native ไทย", 32))',
        'setGame({update: update, draw: draw})',
        'fps(60)',
        '',
      ].join('\n'));
      const exported = exportNative(dir, 'linux', { runtimeDir, fontDir: FONT_DIR });
      const out = execFileSync(exported.executable, ['--frames', '2'], { encoding: 'utf8', timeout: 15000 });
      const lines = out.trim().split('\n');
      assert.ok(lines.includes('true false'));
      assert.ok(lines.includes('152.00000000000003'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
} else {
  console.log('SKIP: set TMR_LINUX_BIN to run the exported single-file Linux runtime test');
}

if (fs.existsSync(LINUX_RUNTIME_BIN)) {
  test('exported Linux native runtime seeds random() fresh for every launch', () => {
    const dir = makeProject();
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-rng-rt-'));
    try {
      fs.writeFileSync(path.join(dir, 'game.tsl'), [
        'function draw():',
        '  pass',
        'print(random())',
        'setGame({draw: draw})',
        '',
      ].join('\n'));
      fs.copyFileSync(LINUX_RUNTIME_BIN, path.join(runtimeDir, 'tmr-linux'));
      fs.chmodSync(path.join(runtimeDir, 'tmr-linux'), 0o755);
      if (fs.existsSync(LINUX_SETUP_BIN)) {
        fs.copyFileSync(LINUX_SETUP_BIN, path.join(runtimeDir, 'tmr-linux-setup'));
        fs.chmodSync(path.join(runtimeDir, 'tmr-linux-setup'), 0o755);
      }
      const exported = exportNative(dir, 'linux', { runtimeDir, fontDir: FONT_DIR });
      const firstValues = [];
      for (let run = 0; run < 4; run++) {
        const result = spawnSync(exported.executable, ['--frames', '1'], { encoding: 'utf8', timeout: 15000 });
        assert.equal(result.status, 0, result.stderr);
        const value = Number(result.stdout.trim().split('\n')[0]);
        assert.ok(Number.isFinite(value) && value >= 0 && value < 1, 'random() is in [0,1): ' + result.stdout);
        firstValues.push(value);
      }
      assert.ok(new Set(firstValues).size > 1, 'first random() value varies between app launches: ' + firstValues.join(', '));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
}

if (fs.existsSync(LINUX_SETUP_BIN) && fs.existsSync(LINUX_RUNTIME_BIN)) {
  test('exported Linux setup installs silently, embeds icon, writes desktop entry, and uninstalls cleanly', () => {
    const dir = makeProject({ 'icon.png': makePng(8, 8, Buffer.alloc(8 * 8 * 4, 200)) });
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-linux-setup-rt-'));
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-linux-setup-home-'));
    const installDir = path.join(home, 'My Studio', 'install-target');
    const dataHome = path.join(home, '.local', 'share');
    try {
      fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({
        exclude: [],
        native: { title: 'Setup Demo', studioName: 'Studio Name', appId: 'com.example.setupdemo', width: 640, height: 480, orientation: 'landscape', versionName: '2.0.0', versionCode: 2 },
      }));
      fs.copyFileSync(LINUX_RUNTIME_BIN, path.join(runtimeDir, 'tmr-linux'));
      fs.chmodSync(path.join(runtimeDir, 'tmr-linux'), 0o755);
      fs.copyFileSync(LINUX_SETUP_BIN, path.join(runtimeDir, 'tmr-linux-setup'));
      fs.chmodSync(path.join(runtimeDir, 'tmr-linux-setup'), 0o755);
      const exported = exportNative(dir, 'linux', { runtimeDir, fontDir: FONT_DIR });
      const setupPath = path.join(exported.directory, exported.name + '-setup');
      assert.ok(fs.existsSync(setupPath), 'linux setup exists next to the game');
      assert.ok((fs.statSync(setupPath).mode & 0o111) !== 0, 'linux setup is executable');
      const parsed = extractSetupPackage(setupPath);
      assert.match(parsed.config, /^mode=game$/m);
      assert.match(parsed.config, new RegExp('^launcher=' + exported.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'm'));
      assert.match(parsed.config, /^iconFile=icon\.png$/m);
      assert.match(parsed.config, /^setupPackOffset=\d+$/m);
      assert.match(parsed.config, /^setupPackSize=[1-9]\d*$/m);
      assert.match(parsed.config, /^iconWidth=64$/m);
      assert.match(parsed.config, /^iconHeight=64$/m);
      execFileSync(setupPath, ['--silent', '--dir=' + installDir], {
        env: { ...process.env, HOME: home, XDG_DATA_HOME: dataHome, TMFORGE_GAMES_ROOT: '', TMFORGE_ROOT: '' },
        stdio: 'pipe',
        timeout: 15000,
      });
      const installedExe = path.join(installDir, exported.name);
      assert.ok(fs.existsSync(installedExe), 'installed executable exists');
      assert.ok(fs.readFileSync(installedExe).equals(fs.readFileSync(exported.executable)), 'installed executable matches exported executable');
      assert.ok(fs.existsSync(path.join(installDir, 'icon.png')), 'icon.png installed');
      const desktopPath = path.join(dataHome, 'applications', 'com.example.setupdemo.desktop');
      assert.ok(fs.existsSync(desktopPath), 'desktop entry created');
      const desktop = fs.readFileSync(desktopPath, 'utf8');
      assert.match(desktop, new RegExp('^Exec="' + path.join(installDir, exported.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"$', 'm'));
      assert.match(desktop, /^Icon=com\.example\.setupdemo$/m);
      assert.ok(fs.existsSync(path.join(dataHome, 'icons', 'hicolor', '256x256', 'apps', 'com.example.setupdemo.png')), 'desktop icon installed');
      const copiedSetup = path.join(installDir, exported.name + '-setup');
      assert.ok(fs.existsSync(copiedSetup), 'installer copies itself into the installed game folder');
      assert.ok(fs.existsSync(path.join(installDir, '.tmforge-installed')), 'install marker written for the uninstaller');
      execFileSync(copiedSetup, ['--uninstall', '--silent'], {
        env: { ...process.env, HOME: home, XDG_DATA_HOME: dataHome, TMFORGE_GAMES_ROOT: '', TMFORGE_ROOT: '' },
        stdio: 'pipe',
        timeout: 15000,
      });
      assert.equal(fs.existsSync(installDir), false, 'uninstall removes the installed game folder');
      assert.equal(fs.existsSync(desktopPath), false, 'uninstall removes the desktop entry');
      assert.equal(fs.existsSync(path.join(dataHome, 'icons', 'hicolor', '256x256', 'apps', 'com.example.setupdemo.png')), false, 'uninstall removes the desktop icon');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(runtimeDir, { recursive: true, force: true });
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
} else {
  console.log('SKIP: set TMR_LINUX_BIN and TMR_LINUX_SETUP_BIN to run the exported Linux setup test');
}

if (fs.existsSync(WINDOWS_RUNTIME_BIN)) {
  test('Windows export adds PE version resource and custom icon', () => {
  const dir = makeProject({ 'icon.png': makePng(4, 4, Buffer.alloc(64, 255)) });
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-win-res-'));
  try {
    fs.writeFileSync(path.join(runtimeDir, 'tmr-windows.exe'), makeFakePe());
    fs.writeFileSync(path.join(runtimeDir, 'tmr-windows-setup.exe'), makeFakeSetupTemplate(makeFakePe()));
    fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({ native: { title: 'PE Game', appId: 'com.example.pegame', versionName: '2.3.4', versionCode: 4, icon: 'icon.png' } }));
    const win = exportNative(dir, 'windows', { runtimeDir, fontDir: FONT_DIR });
    const buf = fs.readFileSync(win.executable);
    assert.equal(buf.subarray(0, 2).toString('ascii'), 'MZ');
    assert.ok(buf.includes(Buffer.from('.rsrc', 'ascii')));
    assert.ok(buf.includes(Buffer.from('VS_VERSION_INFO', 'utf16le')), 'VS_VERSION_INFO key present');
    assert.ok(buf.includes(Buffer.from('PE Game', 'utf16le')));
    assert.ok(buf.includes(Buffer.from('2.3.4', 'utf16le')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(runtimeDir, { recursive: true, force: true }); }
});

test('Windows export embeds the real PE template with pack footer', () => {
    const dir = makeProject();
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-win-rt-'));
    try {
      fs.copyFileSync(WINDOWS_RUNTIME_BIN, path.join(runtimeDir, 'tmr-windows.exe'));
      if (fs.existsSync(WINDOWS_SETUP_BIN)) fs.copyFileSync(WINDOWS_SETUP_BIN, path.join(runtimeDir, 'tmr-windows-setup.exe'));
      const win = exportNative(dir, 'windows', { runtimeDir, fontDir: FONT_DIR });
      const buf = fs.readFileSync(win.executable);
      assert.equal(buf.subarray(0, 2).toString('ascii'), 'MZ');
      assert.ok(tmpk.readTmpk(extractPackFromExecutable(win.executable)).entries.some(e => e.path === 'game.tslb'));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(runtimeDir, { recursive: true, force: true }); }
  });
}

test('icon conversion encodes PNG, resizes square icons and builds Windows multi-size ICO resources', () => {
  const rgba = Buffer.alloc(4 * 4 * 4);
  for (let i = 0; i < 16; i++) {
    rgba[i * 4] = 255; rgba[i * 4 + 1] = 0; rgba[i * 4 + 2] = 0; rgba[i * 4 + 3] = 255;
  }
  const png = encodePng(4, 4, rgba);
  const decoded = decodePng(png);
  assert.equal(decoded.width, 4); assert.equal(decoded.height, 4);
  assert.ok(decoded.data.equals(rgba));
  const small = resizeSquareRgba(rgba, 4, 4, 2);
  assert.equal(small.length, 2 * 2 * 4);
  for (let i = 0; i < 4; i++) {
    assert.equal(small[i * 4], 255); assert.equal(small[i * 4 + 3], 255);
  }
  const icon = pe.makeIconResources(iconPngAtSize(png, 512));
  assert.deepEqual(icon.icons.map(i => i.size), WINDOWS_ICON_SIZES);
  assert.equal(icon.group.readUInt16LE(4), WINDOWS_ICON_SIZES.length);
  for (const img of icon.icons) {
    if (img.size === 256) assert.ok(img.data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])));
    else assert.equal(img.data.readUInt32LE(0), 40);
  }
  assert.deepEqual(Object.keys(ANDROID_DENSITIES), ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']);
});

test('native export preserves user-set mixed-case title in files, folders, setup and shortcuts', () => {
  const dir = makeProject({ 'icon.png': makePng(8, 8, Buffer.alloc(8 * 8 * 4, 200)) });
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-case-rt-'));
  try {
    fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({
      native: { title: 'MyGameHD', studioName: 'My Studio', appId: 'com.example.mygamehd', width: 640, height: 480, orientation: 'landscape', icon: 'icon.png' },
    }));
    fs.writeFileSync(path.join(runtimeDir, 'tmr-linux'), Buffer.from('ELFTEST-BINARY\0\0\0'));
    fs.writeFileSync(path.join(runtimeDir, 'tmr-linux-setup'), makeFakeSetupTemplate());
    fs.writeFileSync(path.join(runtimeDir, 'tmr-windows.exe'), makeFakePe());
    fs.writeFileSync(path.join(runtimeDir, 'tmr-windows-setup.exe'), makeFakeSetupTemplate(makeFakePe()));
    const linux = exportNative(dir, 'linux', { runtimeDir, fontDir: FONT_DIR });
    assert.equal(linux.name, 'MyGameHD');
    assert.equal(path.basename(linux.directory), 'MyGameHD-linux-native');
    assert.equal(path.basename(linux.executable), 'MyGameHD');
    assert.ok(fs.existsSync(path.join(linux.directory, 'MyGameHD-setup')));
    const parsedLinux = extractSetupPackage(path.join(linux.directory, 'MyGameHD-setup'));
    assert.match(parsedLinux.config, /^name=MyGameHD$/m);
    assert.match(parsedLinux.config, /^title=MyGameHD$/m);
    assert.match(parsedLinux.config, /^exeName=MyGameHD$/m);
    const installScript = fs.readFileSync(path.join(linux.directory, 'install.sh'), 'utf8');
    assert.match(installScript, /^APP_NAME='MyGameHD'$/m);
    assert.match(installScript, /^APP_TITLE='MyGameHD'$/m);
    const win = exportNative(dir, 'windows', { runtimeDir, fontDir: FONT_DIR });
    assert.equal(win.name, 'MyGameHD');
    assert.equal(path.basename(win.directory), 'MyGameHD-windows-native');
    assert.equal(path.basename(win.executable), 'MyGameHD.exe');
    assert.ok(fs.existsSync(path.join(win.directory, 'MyGameHD-setup.exe')));
    const parsedWin = extractSetupPackage(path.join(win.directory, 'MyGameHD-setup.exe'));
    assert.match(parsedWin.config, /^name=MyGameHD$/m);
    assert.match(parsedWin.config, /^title=MyGameHD$/m);
    assert.match(parsedWin.config, /^exeName=MyGameHD\.exe$/m);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(runtimeDir, { recursive: true, force: true });
  }
});

test('Linux native export includes install.sh for Super menu desktop entry and icon', () => {
  const dir = makeProject({ 'icon.png': makePng(8, 8, Buffer.alloc(8 * 8 * 4, 200)) });
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-linux-inst-rt-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-linux-inst-home-'));
  try {
    fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({
      exclude: [],
      native: { title: 'Native Demo', studioName: 'Studio Name', appId: 'com.example.nativedemo', width: 640, height: 480, orientation: 'landscape', versionName: '1.2.3', versionCode: 7 },
    }));
    fs.writeFileSync(path.join(runtimeDir, 'tmr-linux'), Buffer.from('ELFTEST-BINARY\0\0\0'));
    fs.writeFileSync(path.join(runtimeDir, 'tmr-linux-setup'), makeFakeSetupTemplate());
    const linux = exportNative(dir, 'linux', { runtimeDir, fontDir: FONT_DIR });
    const installPath = path.join(linux.directory, 'install.sh');
    assert.ok(fs.existsSync(installPath), 'install.sh exists next to native executable');
    assert.ok((fs.statSync(installPath).mode & 0o111) !== 0, 'install.sh is executable');
    const exportedIcon = path.join(linux.directory, 'icon.png');
    assert.ok(fs.existsSync(exportedIcon), 'icon.png copied for desktop use');
    const iconDecoded = decodePng(fs.readFileSync(exportedIcon));
    assert.equal(iconDecoded.width, 256);
    assert.equal(iconDecoded.height, 256);
    const root = path.join(home, 'Studio Name');
    const dataHome = path.join(home, '.local', 'share');
    execFileSync('/bin/bash', [installPath], {
      env: { ...process.env, HOME: home, XDG_DATA_HOME: dataHome },
      stdio: 'pipe',
    });
    const installedExe = path.join(root, linux.name, linux.name);
    assert.ok(fs.existsSync(installedExe), 'executable installed into ~/<Studio Name>/<name>');
    assert.ok((fs.statSync(installedExe).mode & 0o111) !== 0);
    assert.ok(fs.existsSync(path.join(root, linux.name, 'icon.png')));
    const desktopPath = path.join(dataHome, 'applications', 'com.example.nativedemo.desktop');
    assert.ok(fs.existsSync(desktopPath), 'desktop entry created in ~/.local/share/applications');
    const desktop = fs.readFileSync(desktopPath, 'utf8');
    assert.match(desktop, /^\[Desktop Entry\]$/m);
    assert.match(desktop, /^Name=Native Demo$/m);
    assert.match(desktop, new RegExp('^Exec="' + installedExe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"$', 'm'));
    assert.equal(fs.readFileSync(installPath, 'utf8').includes('\r'), false, 'install.sh uses LF line endings');
    assert.match(desktop, /^Icon=com\.example\.nativedemo$/m);
    assert.match(desktop, /^Categories=Game;$/m);
    assert.match(desktop, /^StartupWMClass=com\.example\.nativedemo$/m);
    const installedIcon = path.join(dataHome, 'icons', 'hicolor', '256x256', 'apps', 'com.example.nativedemo.png');
    assert.ok(fs.existsSync(installedIcon), 'desktop icon installed in hicolor theme');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(runtimeDir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Windows native export writes runnable exe and setup exe installing under Studio Name', () => {
  const dir = makeProject({ 'icon.png': makePng(8, 8, Buffer.alloc(8 * 8 * 4, 255)) });
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-win-setup-rt-'));
  try {
    fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({
      exclude: [],
      native: { title: 'Win Setup Game', studioName: 'My Studio', appId: 'com.example.winsetup', width: 640, height: 480 },
    }));
    fs.writeFileSync(path.join(runtimeDir, 'tmr-windows.exe'), makeFakePe());
    fs.writeFileSync(path.join(runtimeDir, 'tmr-windows-setup.exe'), makeFakeSetupTemplate(makeFakePe()));
    const win = exportNative(dir, 'windows', { runtimeDir, fontDir: FONT_DIR });
    assert.equal(win.config.studioName, 'My Studio');
    assert.ok(fs.existsSync(path.join(win.directory, win.name + '.exe')));
    const setupPath = path.join(win.directory, win.name + '-setup.exe');
    assert.ok(fs.existsSync(setupPath), 'setup exe exists');
    for (const file of ['install.bat', 'setup.bat', 'setup.ps1']) {
      assert.equal(fs.existsSync(path.join(win.directory, file)), false, file + ' is not emitted');
    }
    const parsed = extractSetupPackage(setupPath);
    assert.ok(parsed.payload.equals(fs.readFileSync(win.executable)), 'embedded payload is the runnable game exe');
    assert.match(parsed.config, /^studioName=My Studio$/m);
    assert.match(parsed.config, new RegExp('^name=' + win.name + '$', 'm'));
    assert.match(parsed.config, /^title=Win Setup Game$/m);
    assert.match(parsed.config, new RegExp('^exeName=' + win.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.exe$', 'm'));
    assert.match(parsed.config, /^appId=com\.example\.winsetup$/m);
  assert.match(parsed.config, /^versionName=1\.0\.0$/m);
  assert.match(parsed.config, /^mode=game$/m);
  assert.match(parsed.config, /^setupPackOffset=\d+$/m);
  assert.match(parsed.config, /^setupPackSize=\d+$/m);
    assert.ok(parsed.buf.includes(Buffer.from('.rsrc', 'ascii')), 'setup exe has PE resources');
    assert.ok(parsed.buf.includes(Buffer.from('Win Setup Game Setup', 'utf16le')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(runtimeDir, { recursive: true, force: true }); }
});

test('project root icon.png is auto-detected for Linux and Windows native exports', () => {
  const icon = makePng(8, 8, Buffer.alloc(8 * 8 * 4, 255));
  const dir = makeProject({ 'icon.png': icon });
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-icon-rt-'));
  try {
    const cfg = loadNativeConfig(dir);
    assert.equal(cfg.icon, 'icon.png');
    fs.writeFileSync(path.join(runtimeDir, 'tmr-linux'), Buffer.from('ELFTEST-BINARY\0\0\0'));
    fs.writeFileSync(path.join(runtimeDir, 'tmr-linux-setup'), makeFakeSetupTemplate());
    fs.writeFileSync(path.join(runtimeDir, 'tmr-windows.exe'), makeFakePe());
    fs.writeFileSync(path.join(runtimeDir, 'tmr-windows-setup.exe'), makeFakeSetupTemplate(makeFakePe()));
    const linux = exportNative(dir, 'linux', { runtimeDir, fontDir: FONT_DIR });
    assert.equal(linux.config.icon, 'icon.png');
    const pack = tmpk.readTmpk(extractPackFromExecutable(linux.executable));
    assert.ok(pack.entries.some(e => e.path === 'icon.png' && e.type === tmpk.TYPE.PNG));
    const runtimeCfg = pack.entries.find(e => e.path === 'runtime.cfg').data.toString('utf8');
    assert.match(runtimeCfg, /^icon=icon\.png$/m);
    const win = exportNative(dir, 'windows', { runtimeDir, fontDir: FONT_DIR });
    assert.equal(win.config.icon, 'icon.png');
    const winBuf = fs.readFileSync(win.executable);
    assert.ok(winBuf.includes(Buffer.from('.rsrc', 'ascii')));
    assert.ok(winBuf.includes(Buffer.from('VS_VERSION_INFO', 'utf16le')));
    // Empty native.icon no longer disables the root icon; every native export needs an icon.
    fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({ native: { title: 'No Icon Override', icon: '' } }));
    assert.equal(loadNativeConfig(dir).icon, 'icon.png');
    fs.rmSync(path.join(dir, 'icon.png'));
    assert.equal(loadNativeConfig(dir).icon, null);
    assert.throws(() => exportNative(dir, 'linux', { runtimeDir, fontDir: FONT_DIR }), /requires an icon/);
    // An explicit other PNG overrides the root icon.
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'assets/alt.png'), makePng(4, 4, Buffer.alloc(4 * 4 * 4, 128)));
    fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({ native: { title: 'Alt Icon', icon: 'assets/alt.png' } }));
    assert.equal(loadNativeConfig(dir).icon, 'assets/alt.png');
    // A malformed root icon.png is rejected.
    fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({ native: { title: 'Bad Icon' } }));
    fs.writeFileSync(path.join(dir, 'icon.png'), Buffer.from('not a png'));
    assert.throws(() => loadNativeConfig(dir), /valid PNG/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(runtimeDir, { recursive: true, force: true }); }
});


test('Windows native export bundles Vulkan SwiftShader companions beside exe and in setup', () => {
  const dir = makeProject();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-win-companion-root-'));
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-win-companion-rt-'));
  try {
    const companion = path.join(root, 'tma-windows');
    fs.mkdirSync(companion, { recursive: true });
    fs.writeFileSync(path.join(runtimeDir, 'tmr-windows.exe'), makeFakePe());
    fs.writeFileSync(path.join(runtimeDir, 'tmr-windows-setup.exe'), makeFakeSetupTemplate(makeFakePe()));
    const files = {
      'vulkan-1.dll': Buffer.from('FAKE-VULKAN-LOADER'),
      'vk_swiftshader.dll': Buffer.from('FAKE-SWIFTSHADER'),
      'vk_swiftshader_icd.json': Buffer.from('{\"file_format_version\":\"1.0.0\"}'),
    };
    for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(companion, name), data);
    const win = exportNative(dir, 'windows', { root, runtimeDir, fontDir: FONT_DIR });
    for (const [name, data] of Object.entries(files)) {
      assert.ok(fs.existsSync(path.join(win.directory, name)), name + ' copied next to exe');
      assert.ok(fs.readFileSync(path.join(win.directory, name)).equals(data));
    }
    const parsed = extractSetupPackage(path.join(win.directory, win.name + '-setup.exe'));
    assert.match(parsed.config, /^extraCount=3$/m);
    assert.match(parsed.config, /^extra0Name=vulkan-1\.dll$/m);
    assert.match(parsed.config, /^extra1Name=vk_swiftshader\.dll$/m);
    assert.match(parsed.config, /^extra2Name=vk_swiftshader_icd\.json$/m);
    for (const [name, data] of Object.entries(files)) {
      const re = new RegExp('^extra(\\d)Name=' + name.replace(/\./g, '\\.') + '$', 'm');
      const m = parsed.config.match(re);
      assert.ok(m, 'extra name present for ' + name);
      const off = Number(parsed.config.match(new RegExp('^extra' + m[1] + 'Offset=(\\d+)$', 'm'))[1]);
      const size = Number(parsed.config.match(new RegExp('^extra' + m[1] + 'Size=(\\d+)$', 'm'))[1]);
      assert.ok(parsed.buf.subarray(off, off + size).equals(data), 'embedded extra payload ' + name);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(runtimeDir, { recursive: true, force: true });
  }
});

console.log(`\nAll ${passed} native export tests passed`);
