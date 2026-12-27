// Owner: Time And Time Studio
// APK Signature Scheme v2 signer and self-signed certificate generator using
// node:crypto + a small DER encoder (no external keytool/apksigner needed).
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const V2_SCHEME_ID = 0x7109871a;
const ALG_RSA_PKCS1_SHA256 = 0x0103;
const APK_SIG_BLOCK_MAGIC = Buffer.from('APK Sig Block 42', 'ascii');

function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0, 0); return b; }
function u64(n) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n), 0); return b; }
function lp(buf) { return Buffer.concat([u32(buf.length), buf]); }

function derLength(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) { bytes.unshift(n & 0xff); n >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function derTlv(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}
function derSeq(...parts) { return derTlv(0x30, Buffer.concat(parts.filter(Boolean))); }
function derSet(...parts) { return derTlv(0x31, Buffer.concat(parts)); }
function derInt(value) {
  let buf;
  if (Buffer.isBuffer(value)) buf = value;
  else if (typeof value === 'bigint') {
    let hex = value.toString(16);
    if (hex.length % 2) hex = '0' + hex;
    buf = Buffer.from(hex, 'hex');
  } else {
    let n = value;
    const bytes = [];
    do { bytes.unshift(n & 0xff); n = Math.floor(n / 256); } while (n > 0);
    buf = Buffer.from(bytes);
  }
  let i = 0;
  while (i < buf.length - 1 && buf[i] === 0) i++;
  buf = buf.subarray(i);
  if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0]), buf]);
  return derTlv(0x02, buf);
}
function derNull() { return Buffer.from([0x05, 0x00]); }
function derOid(oid) {
  const parts = oid.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i];
    const enc = [v & 0x7f];
    v = Math.floor(v / 128);
    while (v > 0) { enc.unshift((v & 0x7f) | 0x80); v = Math.floor(v / 128); }
    out.push(...enc);
  }
  return derTlv(0x06, Buffer.from(out));
}
function derUtf8(str) { return derTlv(0x0c, Buffer.from(str, 'utf8')); }
function derUtcTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const s = pad(date.getUTCFullYear() % 100) + pad(date.getUTCMonth() + 1) + pad(date.getUTCDate()) +
    pad(date.getUTCHours()) + pad(date.getUTCMinutes()) + pad(date.getUTCSeconds()) + 'Z';
  return derTlv(0x17, Buffer.from(s, 'ascii'));
}
function derBitString(buf) { return derTlv(0x03, Buffer.concat([Buffer.from([0]), buf])); }
function derName(commonName) {
  return derSeq(derSet(derSeq(derOid('2.5.4.3'), derUtf8(commonName))));
}
function derAlgorithmSha256Rsa() {
  return derSeq(derOid('1.2.840.113549.1.1.11'), derNull());
}

function createSelfSignedCert(privateKey, commonName = 'TMR Android') {
  const publicKey = crypto.createPublicKey(privateKey);
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const serial = crypto.randomBytes(16);
  serial[0] &= 0x7f;
  if (serial[0] === 0) serial[0] = 1;
  const now = new Date();
  const notBefore = new Date(now.getTime() - 24 * 3600 * 1000);
  const notAfter = new Date(Date.UTC(now.getUTCFullYear() + 10, now.getUTCMonth(), now.getUTCDate()));
  const alg = derAlgorithmSha256Rsa();
  const name = derName(commonName);
  const tbs = derSeq(
    derTlv(0xa0, derInt(2)),
    derInt(serial),
    alg,
    name,
    derSeq(derUtcTime(notBefore), derUtcTime(notAfter)),
    name,
    spki
  );
  const signature = crypto.sign('sha256', tbs, privateKey);
  return derSeq(tbs, alg, derBitString(signature));
}

function derToPem(der, label = 'CERTIFICATE') {
  const b64 = der.toString('base64').replace(/(.{64})/g, '$1\n').trim();
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`;
}

function safeKeyName(appId) {
  return String(appId || 'game').replace(/[^A-Za-z0-9._-]+/g, '_');
}

function signingKeyPaths(appId, options = {}) {
  const keyDir = options.keyDir || process.env.TMR_ANDROID_KEY_DIR || path.join(os.homedir(), '.tmg-studio', 'keys');
  const base = safeKeyName(appId);
  return {
    keyDir,
    keyPath: path.join(keyDir, base + '.key.pem'),
    certPath: path.join(keyDir, base + '.cert.pem'),
    certDerPath: path.join(keyDir, base + '.cert.der'),
  };
}

function fingerprintSha256(certDer) {
  return crypto.createHash('sha256').update(certDer).digest('hex');
}

function signingKeyInfo(appId, options = {}) {
  const paths = signingKeyPaths(appId, options);
  const keyExists = fs.existsSync(paths.keyPath);
  const certExists = fs.existsSync(paths.certPath) || fs.existsSync(paths.certDerPath);
  let fingerprint = null;
  if (fs.existsSync(paths.certDerPath)) {
    try { fingerprint = fingerprintSha256(fs.readFileSync(paths.certDerPath)); } catch {}
  } else if (fs.existsSync(paths.certPath)) {
    try {
      const m = fs.readFileSync(paths.certPath, 'utf8').match(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/);
      if (m) fingerprint = fingerprintSha256(Buffer.from(m[1].replace(/\s+/g, ''), 'base64'));
    } catch {}
  }
  return {
    appId,
    keyDir: paths.keyDir,
    keyPath: paths.keyPath,
    certPath: paths.certPath,
    certDerPath: paths.certDerPath,
    keyExists,
    certExists,
    ready: keyExists && certExists,
    fingerprint,
  };
}

function createSigningKey(appId, options = {}) {
  const key = ensureSigningKey(appId, options);
  return { ...signingKeyInfo(appId, options), generated: key.generated, fingerprint: fingerprintSha256(key.certDer) };
}

function ensureSigningKey(appId, options = {}) {
  const { keyDir, keyPath, certPath, certDerPath } = signingKeyPaths(appId, options);
  fs.mkdirSync(keyDir, { recursive: true });
  let privateKey, certDer, generated = false;
  if (fs.existsSync(keyPath)) {
    const keyPem = fs.readFileSync(keyPath, 'utf8');
    privateKey = crypto.createPrivateKey(keyPem);
    if (fs.existsSync(certDerPath)) certDer = fs.readFileSync(certDerPath);
    else if (fs.existsSync(certPath)) {
      const m = fs.readFileSync(certPath, 'utf8').match(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/);
      if (!m) throw new Error('Invalid Android certificate file: ' + certPath);
      certDer = Buffer.from(m[1].replace(/\s+/g, ''), 'base64');
    } else {
      certDer = createSelfSignedCert(privateKey, 'TMR ' + appId);
      fs.writeFileSync(certPath, derToPem(certDer));
      fs.writeFileSync(certDerPath, certDer);
      try { fs.chmodSync(certPath, 0o644); fs.chmodSync(certDerPath, 0o644); } catch {}
    }
  } else {
    const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    privateKey = pair.privateKey;
    certDer = createSelfSignedCert(privateKey, 'TMR ' + appId);
    fs.writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    fs.writeFileSync(certPath, derToPem(certDer));
    fs.writeFileSync(certDerPath, certDer);
    try { fs.chmodSync(keyPath, 0o600); fs.chmodSync(certPath, 0o644); fs.chmodSync(certDerPath, 0o644); } catch {}
    generated = true;
  }
  return {
    keyDir, keyPath, certPath, certDerPath, privateKey, certDer, generated,
    publicKeyDer: crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' }),
    fingerprint: fingerprintSha256(certDer),
  };
}

function apkContentDigest(entriesBuf, centralBuf, eocdBuf) {
  // APK Signature Scheme v2 hashes the three ZIP segments (entries, central
  // directory, EOCD) separately; each segment is split into 1 MiB chunks.
  const segments = [entriesBuf, centralBuf, eocdBuf];
  const chunkSize = 1024 * 1024;
  const chunkDigests = [];
  for (const segment of segments) {
    if (!segment || segment.length === 0) continue;
    for (let off = 0; off < segment.length; off += chunkSize) {
      const chunk = segment.subarray(off, Math.min(segment.length, off + chunkSize));
      const h = crypto.createHash('sha256');
      h.update(Buffer.from([0xa5]));
      h.update(u32(chunk.length));
      h.update(chunk);
      chunkDigests.push(h.digest());
    }
  }
  const top = crypto.createHash('sha256');
  top.update(Buffer.from([0x5a]));
  top.update(u32(chunkDigests.length));
  for (const d of chunkDigests) top.update(d);
  return top.digest();
}

function encodeIntBytesPairs(pairs) {
  // length-prefixed sequence of length-prefixed (uint32 id + bytes) pairs
  return Buffer.concat(pairs.map(({ id, bytes }) => Buffer.concat([
    u32(8 + bytes.length), u32(id), u32(bytes.length), bytes,
  ])));
}

function buildV2SignerValue(key, certDer, digest) {
  const digests = encodeIntBytesPairs([{ id: ALG_RSA_PKCS1_SHA256, bytes: digest }]);
  const certificates = lp(certDer);
  const additionalAttrs = Buffer.alloc(0);
  // Signed data fields are individually length-prefixed.
  const signedData = Buffer.concat([lp(digests), lp(certificates), lp(additionalAttrs)]);
  const signature = crypto.sign('sha256', signedData, key.privateKey);
  const signatures = encodeIntBytesPairs([{ id: ALG_RSA_PKCS1_SHA256, bytes: signature }]);
  const publicKey = key.publicKeyDer;
  const signerBlock = Buffer.concat([lp(signedData), lp(signatures), lp(publicKey)]);
  // v2 scheme value: length-prefixed sequence of length-prefixed signer blocks.
  return lp(lp(signerBlock));
}

function buildSigningBlock(value) {
  const pair = Buffer.concat([u64(4 + value.length), u32(V2_SCHEME_ID), value]);
  const size = pair.length + 8 + 16;
  return Buffer.concat([u64(size), pair, u64(size), APK_SIG_BLOCK_MAGIC]);
}

function signApkSections(sections, key) {
  const digestEocd = sections.eocd(sections.entriesBuf.length);
  const digest = apkContentDigest(sections.entriesBuf, sections.centralBuf, digestEocd);
  const value = buildV2SignerValue(key, key.certDer, digest);
  const block = buildSigningBlock(value);
  const finalEocd = sections.eocd(sections.entriesBuf.length + block.length);
  return Buffer.concat([sections.entriesBuf, block, sections.centralBuf, finalEocd]);
}

function verifyApkSections(apk, key) {
  // Minimal self-check of the v2 block structure (useful in tests).
  const magicPos = apk.lastIndexOf(APK_SIG_BLOCK_MAGIC);
  if (magicPos < 0) return { ok: false, reason: 'signing block magic missing' };
  const size2 = Number(apk.readBigUInt64LE(magicPos - 8));
  const blockStart = magicPos + 16 - 8 - size2;
  if (blockStart < 0) return { ok: false, reason: 'signing block start invalid' };
  const size1 = Number(apk.readBigUInt64LE(blockStart));
  if (size1 !== size2) return { ok: false, reason: 'signing block sizes differ' };
  return { ok: true, blockStart, blockEnd: magicPos + 16 };
}

module.exports = {
  V2_SCHEME_ID, ALG_RSA_PKCS1_SHA256,
  createSelfSignedCert, signingKeyPaths, signingKeyInfo, createSigningKey, ensureSigningKey,
  signApkSections, verifyApkSections, apkContentDigest, buildSigningBlock, buildV2SignerValue, derToPem,
};
