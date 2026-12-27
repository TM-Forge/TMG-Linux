// Owner: Time And Time Studio
// Android template patching, AXML manifest, APK alignment and v2 signing tests.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const { patchManifest, dumpManifest, buildStringPool, ANDROID_NS } = require('../server/native/axml');
const { readZip, buildAlignedZipSections } = require('../server/native/zip');
const apksign = require('../server/native/apksign');
const { exportNative } = require('../server/native/export');
const tmpk = require('../server/native/tmpk');
const { decodePng } = require('../server/native/png');

const FONT_DIR = path.join(__dirname, '..', 'TME', 'tme', 'templates', 'web', '_font');
const NO = 0xffffffff;

function attrString(nsIdx, nameIdx, value, strIdx) {
  const b = Buffer.alloc(20);
  b.writeUInt32LE(nsIdx, 0); b.writeUInt32LE(nameIdx, 4); b.writeUInt32LE(strIdx, 8);
  b.writeUInt16LE(8, 12); b.writeUInt8(0, 14); b.writeUInt8(0x03, 15); b.writeUInt32LE(strIdx, 16);
  void value;
  return b;
}
function attrInt(nsIdx, nameIdx, value) {
  const b = Buffer.alloc(20);
  b.writeUInt32LE(nsIdx, 0); b.writeUInt32LE(nameIdx, 4); b.writeUInt32LE(NO, 8);
  b.writeUInt16LE(8, 12); b.writeUInt8(0, 14); b.writeUInt8(0x10, 15); b.writeInt32LE(value, 16);
  return b;
}
function startElement(nameIdx, attrs) {
  const ext = Buffer.alloc(20);
  ext.writeUInt32LE(NO, 0); ext.writeUInt32LE(nameIdx, 4);
  ext.writeUInt16LE(20, 8); ext.writeUInt16LE(20, 10);
  ext.writeUInt16LE(attrs.length, 12);
  ext.writeUInt16LE(0, 14); ext.writeUInt16LE(0, 16); ext.writeUInt16LE(0, 18);
  const body = Buffer.concat([ext, ...attrs]);
  const head = Buffer.alloc(16);
  head.writeUInt16LE(0x0102, 0); head.writeUInt16LE(16, 2); head.writeUInt32LE(16 + body.length, 4);
  head.writeUInt32LE(1, 8); head.writeUInt32LE(NO, 12);
  return Buffer.concat([head, body]);
}
function endElement(nameIdx) {
  const b = Buffer.alloc(24);
  b.writeUInt16LE(0x0103, 0); b.writeUInt16LE(16, 2); b.writeUInt32LE(24, 4);
  b.writeUInt32LE(1, 8); b.writeUInt32LE(NO, 12);
  b.writeUInt32LE(NO, 16); b.writeUInt32LE(nameIdx, 20);
  return b;
}
function buildTestManifest() {
  const strings = [];
  const map = new Map();
  function s(v) { if (map.has(v)) return map.get(v); const i = strings.length; strings.push(v); map.set(v, i); return i; }
  const iAndroid = s(ANDROID_NS);
  const iManifest = s('manifest'); const iPackage = s('package');
  const iVersionCode = s('versionCode'); const iVersionName = s('versionName');
  const iApplication = s('application'); const iLabel = s('label');
  const iActivity = s('activity'); const iName = s('name'); const iNative = s('android.app.NativeActivity');
  const iOrient = s('screenOrientation'); const iExported = s('exported');
  const strPackage = s('com.tmgstudio.template');
  const strVersionName = s('1.0.0');
  const strLabel = s('TMR Game');
  const chunks = [];
  chunks.push(buildStringPool(strings));
  // Resource map chunk (zeros) to exercise extension.
  const rm = Buffer.alloc(8 + strings.length * 4);
  rm.writeUInt16LE(0x0180, 0); rm.writeUInt16LE(8, 2); rm.writeUInt32LE(rm.length, 4);
  chunks.push(rm);
  function startNs(prefix, uri) {
    const b = Buffer.alloc(24);
    b.writeUInt16LE(0x0100, 0); b.writeUInt16LE(16, 2); b.writeUInt32LE(24, 4);
    b.writeUInt32LE(1, 8); b.writeUInt32LE(NO, 12); b.writeUInt32LE(prefix, 16); b.writeUInt32LE(uri, 20);
    return b;
  }
  function endNs(prefix, uri) {
    const b = Buffer.alloc(24);
    b.writeUInt16LE(0x0101, 0); b.writeUInt16LE(16, 2); b.writeUInt32LE(24, 4);
    b.writeUInt32LE(1, 8); b.writeUInt32LE(NO, 12); b.writeUInt32LE(prefix, 16); b.writeUInt32LE(uri, 20);
    return b;
  }
  chunks.push(startNs(s('android'), iAndroid));
  chunks.push(startElement(iManifest, [
    attrString(NO, iPackage, 'com.tmgstudio.template', strPackage),
    attrInt(iAndroid, iVersionCode, 1),
    attrString(iAndroid, iVersionName, '1.0.0', strVersionName),
  ]));
  chunks.push(startElement(iApplication, [
    attrString(iAndroid, iLabel, 'TMR Game', strLabel),
    attrInt(iAndroid, iExported, 1),
  ]));
  chunks.push(startElement(iActivity, [
    attrString(iAndroid, iName, 'android.app.NativeActivity', iNative),
    attrInt(iAndroid, iOrient, 0),
  ]));
  chunks.push(endElement(iActivity));
  chunks.push(endElement(iApplication));
  chunks.push(endElement(iManifest));
  chunks.push(endNs(s('android'), iAndroid));
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.writeUInt16LE(0x0003, 0); header.writeUInt16LE(8, 2); header.writeUInt32LE(8 + body.length, 4);
  return Buffer.concat([header, body]);
}

function makeProject(withIcon = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-android-test-'));
  fs.writeFileSync(path.join(dir, '.tmeconfig'), JSON.stringify({
    native: {
      title: 'My Thai Game', appId: 'com.example.thaigame', versionName: '2.1.0', versionCode: 21,
      orientation: 'portrait', width: 720, height: 1280,
    },
  }));
  if (withIcon) fs.writeFileSync(path.join(dir, 'icon.png'), makePng(8, 8, Buffer.alloc(8 * 8 * 4, 0xcc)));
  fs.writeFileSync(path.join(dir, 'game.tsl'), 'function update(dt):\n  pass\nfunction draw():\n  rect(0, 0, 10, 10, "#ffffff")\nsetGame({update: update, draw: draw})\n');
  return dir;
}

function makeTemplateApk() {
  const manifest = buildTestManifest();
  const entries = [
    { name: 'AndroidManifest.xml', data: manifest, align: 4 },
    { name: 'resources.arsc', data: Buffer.alloc(64, 0xaa), align: 4 },
    { name: 'lib/arm64-v8a/libtmr.so', data: Buffer.concat([Buffer.from('ELF'), Buffer.alloc(200, 0x7f)]), align: 16384 },
    { name: 'lib/x86_64/libtmr.so', data: Buffer.concat([Buffer.from('ELF'), Buffer.alloc(150, 0x7e)]), align: 16384 },
    { name: 'META-INF/OLD.SF', data: Buffer.from('old') , align: 4 },
  ];
  const sec = buildAlignedZipSections(entries);
  return Buffer.concat([sec.entriesBuf, sec.centralBuf, sec.eocd(sec.entriesBuf.length)]);
}

function parseV2Block(apk) {
  const magic = Buffer.from('APK Sig Block 42', 'ascii');
  const magicPos = apk.lastIndexOf(magic);
  assert.ok(magicPos > 0, 'signing block magic');
  const size2 = Number(apk.readBigUInt64LE(magicPos - 8));
  const blockStart = magicPos + 16 - 8 - size2;
  assert.equal(Number(apk.readBigUInt64LE(blockStart)), size2);
  let p = blockStart + 8;
  const end = magicPos - 8;
  const pairs = [];
  while (p < end) {
    const len = Number(apk.readBigUInt64LE(p)); p += 8;
    const id = apk.readUInt32LE(p);
    const value = apk.subarray(p + 4, p + len);
    pairs.push({ id, value });
    p += len;
  }
  assert.equal(p, end);
  const v2 = pairs.find(pair => pair.id === 0x7109871a);
  assert.ok(v2, 'v2 pair present');
  return { blockStart, size: size2, value: v2.value };
}

function readLp(buf, state) {
  const len = buf.readUInt32LE(state.off); state.off += 4;
  const out = buf.subarray(state.off, state.off + len); state.off += len;
  return out;
}

function verifyV2Signature(apk) {
  const { blockStart, value } = parseV2Block(apk);
  const st = { off: 0 };
  const signerSeq = readLp(value, st);
  assert.equal(st.off, value.length);
  const stSeq = { off: 0 };
  const signerBlock = readLp(signerSeq, stSeq);
  assert.equal(stSeq.off, signerSeq.length);
  const s2 = { off: 0 };
  const signedData = readLp(signerBlock, s2);
  const signatures = readLp(signerBlock, s2);
  const publicKey = readLp(signerBlock, s2);
  assert.equal(s2.off, signerBlock.length);
  const sigPair = readLp(signatures, { off: 0 });
  void sigPair;
  // signatures is a length-prefixed sequence of length-prefixed (algId + lp(sig)) pairs.
  const sigSeq = signatures;
  const sigRecLen = sigSeq.readUInt32LE(0);
  assert.equal(sigSeq.readUInt32LE(4), apksign.ALG_RSA_PKCS1_SHA256);
  const sigLen = sigSeq.readUInt32LE(8);
  assert.equal(sigRecLen, 8 + sigLen);
  const signature = sigSeq.subarray(12, 12 + sigLen);
  const keyObj = crypto.createPublicKey({ key: publicKey, format: 'der', type: 'spki' });
  assert.ok(crypto.verify('sha256', signedData, keyObj, signature), 'RSA signature verifies over signed data');
  // Find EOCD and verify content digest.
  const eocdOff = apk.length - 22;
  assert.equal(apk.readUInt32LE(eocdOff), 0x06054b50);
  const cdSize = apk.readUInt32LE(eocdOff + 12);
  const cdOffset = apk.readUInt32LE(eocdOff + 16);
  assert.equal(cdOffset, blockStart + 8 + parseV2Block(apk).size);
  const entriesBuf = apk.subarray(0, blockStart);
  const centralBuf = apk.subarray(cdOffset, cdOffset + cdSize);
  const digestEocd = Buffer.from(apk.subarray(eocdOff, eocdOff + 22));
  digestEocd.writeUInt32LE(blockStart, 16);
  const digest = apksign.apkContentDigest(entriesBuf, centralBuf, digestEocd);
  const sd = { off: 0 };
  const digests = readLp(signedData, sd);
  const certs = readLp(signedData, sd);
  const attrs = readLp(signedData, sd);
  assert.equal(attrs.length, 0);
  const digestRecLen = digests.readUInt32LE(0);
  assert.equal(digests.readUInt32LE(4), apksign.ALG_RSA_PKCS1_SHA256);
  const dlen = digests.readUInt32LE(8);
  assert.equal(digestRecLen, 8 + dlen);
  assert.ok(digests.subarray(12, 12 + dlen).equals(digest), 'content digest matches');
  const certState = { off: 0 };
  const certDer = readLp(certs, certState);
  const cert = new crypto.X509Certificate(certDer);
  assert.ok(cert.publicKey.export({ type: 'spki', format: 'der' }).equals(publicKey));
}

function makePng(width, height, rgba) {
  const zlib = require('node:zlib');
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
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS:', name); }
  catch (err) { console.error('FAIL:', name); console.error(err.stack || err); process.exit(1); }
}

test('AXML manifest patch updates package, version, label and orientation', () => {
  const original = buildTestManifest();
  const before = dumpManifest(original);
  assert.equal(before.elements.find(e => e.name === 'manifest').attrs.find(a => a.name === 'package').data, 'com.tmgstudio.template');
  const patched = patchManifest(original, {
    packageName: 'com.example.thaigame', versionCode: 21, versionName: '2.1.0',
    label: 'My Thai Game', orientation: 'portrait',
  });
  const after = dumpManifest(patched);
  const manifest = after.elements.find(e => e.name === 'manifest');
  assert.equal(manifest.attrs.find(a => a.name === 'package').data, 'com.example.thaigame');
  assert.equal(manifest.attrs.find(a => a.name === 'versionName').data, '2.1.0');
  assert.equal(manifest.attrs.find(a => a.name === 'versionCode').data, 21);
  const app = after.elements.find(e => e.name === 'application');
  assert.equal(app.attrs.find(a => a.name === 'label').data, 'My Thai Game');
  const activity = after.elements.find(e => e.name === 'activity');
  assert.equal(activity.attrs.find(a => a.name === 'screenOrientation').data, 1);
});

test('APK export rebuilds aligned zip, patches manifest, signs v2 and stores game pack', () => {
  const dir = makeProject();
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-android-rt-'));
  const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-android-keys-'));
  try {
    fs.writeFileSync(path.join(runtimeDir, 'tmr-android-template.apk'), makeTemplateApk());
    const result = exportNative(dir, 'android', { runtimeDir, keyDir, fontDir: FONT_DIR });
    assert.equal(result.platform, 'android');
    assert.ok(result.apk.endsWith('.apk'));
    assert.ok(result.abis.includes('arm64-v8a') && result.abis.includes('x86_64'));
    const apk = fs.readFileSync(result.apk);
    const entries = readZip(apk);
    const names = entries.map(e => e.name);
    assert.ok(names.includes('AndroidManifest.xml'));
    assert.ok(names.includes('assets/game.tmpk'));
    assert.ok(!names.some(n => n.startsWith('META-INF/')));
    const manifest = dumpManifest(entries.find(e => e.name === 'AndroidManifest.xml').data);
    const root = manifest.elements.find(e => e.name === 'manifest');
    assert.equal(root.attrs.find(a => a.name === 'package').data, 'com.example.thaigame');
    assert.equal(root.attrs.find(a => a.name === 'versionCode').data, 21);
    assert.equal(root.attrs.find(a => a.name === 'versionName').data, '2.1.0');
    assert.equal(manifest.elements.find(e => e.name === 'application').attrs.find(a => a.name === 'label').data, 'My Thai Game');
    assert.equal(manifest.elements.find(e => e.name === 'activity').attrs.find(a => a.name === 'screenOrientation').data, 1);
    const pack = tmpk.readTmpk(entries.find(e => e.name === 'assets/game.tmpk').data);
    assert.ok(pack.entries.some(e => e.path === 'game.tslb'));
    assert.ok(fs.existsSync(path.join(keyDir, 'com.example.thaigame.key.pem')));
    verifyV2Signature(apk);
    // Alignment of stored .so data offsets to 16 KB.
    const buf = apk;
    let p = 0;
    for (const name of ['lib/arm64-v8a/libtmr.so', 'lib/x86_64/libtmr.so']) {
      const idx = buf.indexOf(Buffer.from(name, 'ascii'));
      assert.ok(idx > 0);
      // Re-parse local headers by scanning from start.
    }
    // Verify every entry's local data offset alignment.
    let local = 0;
    while (local + 30 < buf.length && buf.readUInt32LE(local) === 0x04034b50) {
      const nlen = buf.readUInt16LE(local + 26);
      const elen = buf.readUInt16LE(local + 28);
      const size = buf.readUInt32LE(local + 18);
      const name = buf.toString('utf8', local + 30, local + 30 + nlen);
      const dataOff = local + 30 + nlen + elen;
      const align = name.startsWith('lib/') ? 16384 : 4;
      assert.equal(dataOff % align, 0, `${name} data offset ${dataOff} not aligned to ${align}`);
      local = dataOff + size;
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(runtimeDir, { recursive: true, force: true });
    fs.rmSync(keyDir, { recursive: true, force: true });
  }
});

test('Android export reuses existing signing key on second export', () => {
  const dir = makeProject();
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-android-rt-'));
  const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-android-keys-'));
  try {
    fs.writeFileSync(path.join(runtimeDir, 'tmr-android-template.apk'), makeTemplateApk());
    const a = exportNative(dir, 'android', { runtimeDir, keyDir, fontDir: FONT_DIR });
    const cert1 = fs.readFileSync(path.join(keyDir, 'com.example.thaigame.cert.der'));
    const b = exportNative(dir, 'android', { runtimeDir, keyDir, fontDir: FONT_DIR });
    const cert2 = fs.readFileSync(path.join(keyDir, 'com.example.thaigame.cert.der'));
    assert.ok(cert1.equals(cert2));
    assert.ok(fs.readFileSync(a.apk).length > 1000);
    assert.ok(fs.readFileSync(b.apk).length > 1000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(runtimeDir, { recursive: true, force: true });
    fs.rmSync(keyDir, { recursive: true, force: true });
  }
});

test('Android export rejects missing template APK', () => {
  const dir = makeProject();
  try {
    assert.throws(() => exportNative(dir, 'android', { runtimeDir: os.tmpdir(), keyDir: os.tmpdir(), fontDir: FONT_DIR }), /template APK is missing/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Android export rejects projects without a launcher icon', () => {
  const dir = makeProject(false);
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-android-rt-'));
  const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-android-keys-'));
  try {
    fs.writeFileSync(path.join(runtimeDir, 'tmr-android-template.apk'), makeTemplateApk());
    assert.throws(
      () => exportNative(dir, 'android', { runtimeDir, keyDir, fontDir: FONT_DIR }),
      /Android export requires a launcher icon/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(runtimeDir, { recursive: true, force: true });
    fs.rmSync(keyDir, { recursive: true, force: true });
  }
});

test('Android export uses project root icon.png automatically as launcher icon', () => {
  const dir = makeProject();
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-android-rt-'));
  const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmr-android-keys-'));
  try {
    const icon = makePng(8, 8, Buffer.alloc(8 * 8 * 4, 0xcc));
    fs.writeFileSync(path.join(dir, 'icon.png'), icon);
    fs.writeFileSync(path.join(runtimeDir, 'tmr-android-template.apk'), makeTemplateApk());
    const result = exportNative(dir, 'android', { runtimeDir, keyDir, fontDir: FONT_DIR });
    assert.equal(result.config.icon, 'icon.png');
    const entries = readZip(fs.readFileSync(result.apk));
    const expected = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
    for (const [density, size] of Object.entries(expected)) {
      const entry = entries.find(e => e.name === `res/mipmap-${density}-v4/ic_launcher.png`);
      assert.ok(entry, `launcher icon entry exists for ${density}`);
      const decoded = decodePng(entry.data);
      assert.equal(decoded.width, size, `${density} width`);
      assert.equal(decoded.height, size, `${density} height`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(runtimeDir, { recursive: true, force: true });
    fs.rmSync(keyDir, { recursive: true, force: true });
  }
});

console.log(`\nAll ${passed} Android export tests passed`);
