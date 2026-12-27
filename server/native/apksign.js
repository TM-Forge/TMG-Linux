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
function derGeneralizedTime(date) {
  const pad = (n, width = 2) => String(n).padStart(width, '0');
  const s = pad(date.getUTCFullYear(), 4) + pad(date.getUTCMonth() + 1) + pad(date.getUTCDate()) +
    pad(date.getUTCHours()) + pad(date.getUTCMinutes()) + pad(date.getUTCSeconds()) + 'Z';
  return derTlv(0x18, Buffer.from(s, 'ascii'));
}
function derTime(date) {
  const year = date.getUTCFullYear();
  return year >= 1950 && year <= 2049 ? derUtcTime(date) : derGeneralizedTime(date);
}
function derBitString(buf) { return derTlv(0x03, Buffer.concat([Buffer.from([0]), buf])); }
function derName(details) {
  const rdns = [];
  function add(oid, value, tag) {
    if (!value) return;
    const content = tag === 0x0c ? Buffer.from(value, 'utf8') : Buffer.from(value, 'ascii');
    rdns.push(derSet(derSeq(derOid(oid), derTlv(tag, content))));
  }
  add('2.5.4.6', details.countryName, 0x13);            // C  PrintableString
  add('2.5.4.8', details.stateOrProvinceName, 0x0c);    // ST UTF8String
  add('2.5.4.7', details.localityName, 0x0c);           // L  UTF8String
  add('2.5.4.10', details.organizationName, 0x0c);      // O  UTF8String
  add('2.5.4.11', details.organizationalUnit, 0x0c);    // OU UTF8String
  add('2.5.4.3', details.commonName, 0x0c);             // CN UTF8String
  add('1.2.840.113549.1.9.1', details.emailAddress, 0x16); // emailAddress IA5String
  return derSeq(...rdns);
}
function derAlgorithmSha256Rsa() {
  return derSeq(derOid('1.2.840.113549.1.1.11'), derNull());
}

const RSA_KEY_SIZES = new Set([2048, 3072, 4096]);
const DEFAULT_RSA_KEY_SIZE = 2048;
const DEFAULT_VALIDITY_DAYS = 3650;

// The RSA key size is a TMG build setting, not a per-project form field.
// Read ANDROID_RSA_BITS from build-settings.conf (the bundled copy at runtime).
function configuredRsaKeySize(root = path.resolve(__dirname, '..', '..')) {
  let raw = '';
  try {
    const conf = path.join(root, 'build-settings.conf');
    if (fs.existsSync(conf)) {
      for (const line of fs.readFileSync(conf, 'utf8').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
        const index = trimmed.indexOf('=');
        if (trimmed.slice(0, index).trim() !== 'ANDROID_RSA_BITS') continue;
        raw = trimmed.slice(index + 1).split('#')[0].trim();
        if (raw) break;
      }
    }
  } catch {}
  if (!raw) return DEFAULT_RSA_KEY_SIZE;
  const size = Number(raw);
  if (!Number.isInteger(size) || !RSA_KEY_SIZES.has(size)) {
    throw new Error('ANDROID_RSA_BITS in build-settings.conf must be 2048, 3072 or 4096.');
  }
  return size;
}

function cleanCertificateText(value, label, maxLength) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new Error(label + ' must be text.');
  const trimmed = value.trim();
  if (trimmed.length > maxLength) throw new Error(label + ' must be at most ' + maxLength + ' characters.');
  if (/[\x00-\x1f\x7f]/.test(trimmed)) throw new Error(label + ' must not contain control characters or newlines.');
  return trimmed;
}

function normalizeCertificateDetails(input = {}, appId = '', rsaKeySize = configuredRsaKeySize()) {
  const source = input && typeof input === 'object' ? input : {};
  const keySize = Number(rsaKeySize);
  if (!Number.isInteger(keySize) || !RSA_KEY_SIZES.has(keySize)) {
    throw new Error('ANDROID_RSA_BITS in build-settings.conf must be 2048, 3072 or 4096.');
  }
  const commonName = cleanCertificateText(source.commonName, 'Common Name (CN)', 64);
  const details = {
    commonName: commonName || ('TMR ' + (appId || 'Android')),
    organizationName: cleanCertificateText(source.organizationName, 'Organization (O)', 64),
    organizationalUnit: cleanCertificateText(source.organizationalUnit, 'Organizational Unit (OU)', 64),
    localityName: cleanCertificateText(source.localityName, 'Locality (L)', 128),
    stateOrProvinceName: cleanCertificateText(source.stateOrProvinceName, 'State / Province (ST)', 128),
    countryName: cleanCertificateText(source.countryName, 'Country code (C)', 2).toUpperCase(),
    emailAddress: cleanCertificateText(source.emailAddress, 'Email', 128),
    keySize,
    validityDays: DEFAULT_VALIDITY_DAYS,
  };
  if (details.countryName && !/^[A-Z]{2}$/.test(details.countryName)) {
    throw new Error('Country code (C) must be exactly two letters (for example TH or US).');
  }
  if (details.emailAddress && (!/^[\x21-\x7e]+$/.test(details.emailAddress) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.emailAddress))) {
    throw new Error('Email must be a valid ASCII email address.');
  }
  if (source.validityDays !== undefined && source.validityDays !== null && source.validityDays !== '') {
    const days = Number(source.validityDays);
    if (!Number.isInteger(days) || days < 1 || days > 36500) {
      throw new Error('Validity must be a whole number of days between 1 and 36500.');
    }
    details.validityDays = days;
  }
  return details;
}

function createSelfSignedCert(privateKey, options = {}, appId = '') {
  const input = typeof options === 'string' ? { commonName: options } : (options || {});
  const details = normalizeCertificateDetails(input, appId);
  const publicKey = crypto.createPublicKey(privateKey);
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const serialBytes = crypto.randomBytes(16);
  serialBytes[0] &= 0x7f;
  if (serialBytes[0] === 0) serialBytes[0] = 1;
  const serial = derInt(serialBytes);
  const notBefore = new Date(Date.now() - 24 * 3600 * 1000);
  const notAfter = new Date(notBefore.getTime() + details.validityDays * 86400 * 1000);
  const alg = derAlgorithmSha256Rsa();
  const name = derName(details);
  const tbs = derSeq(
    derTlv(0xa0, derInt(2)),
    serial,
    alg,
    name,
    derSeq(derTime(notBefore), derTime(notAfter)),
    name,
    spki
  );
  const signature = crypto.sign('sha256', tbs, privateKey);
  return derSeq(tbs, alg, derBitString(signature));
}

function certificateDetailsFromDer(certDer) {
  try {
    const cert = new crypto.X509Certificate(certDer);
    const subjectFields = {};
    for (const rawLine of cert.subject.split('\n')) {
      const line = rawLine.trim();
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const value = line.slice(eq + 1).trim();
      if (key === 'CN') subjectFields.commonName = value;
      else if (key === 'O') subjectFields.organizationName = value;
      else if (key === 'OU') subjectFields.organizationalUnit = value;
      else if (key === 'L') subjectFields.localityName = value;
      else if (key === 'ST') subjectFields.stateOrProvinceName = value;
      else if (key === 'C') subjectFields.countryName = value;
      else if (key === 'emailAddress' || key === 'E' || key === '1.2.840.113549.1.9.1') subjectFields.emailAddress = value;
    }
    const from = new Date(cert.validFrom);
    const to = new Date(cert.validTo);
    const validityDays = Number.isFinite(from.getTime()) && Number.isFinite(to.getTime())
      ? Math.max(1, Math.round((to.getTime() - from.getTime()) / (86400 * 1000)))
      : null;
    return {
      commonName: subjectFields.commonName || '',
      organizationName: subjectFields.organizationName || '',
      organizationalUnit: subjectFields.organizationalUnit || '',
      localityName: subjectFields.localityName || '',
      stateOrProvinceName: subjectFields.stateOrProvinceName || '',
      countryName: subjectFields.countryName || '',
      emailAddress: subjectFields.emailAddress || '',
      keySize: cert.publicKey && cert.publicKey.asymmetricKeyDetails ? cert.publicKey.asymmetricKeyDetails.modulusLength || null : null,
      validityDays,
      subject: cert.subject,
      issuer: cert.issuer,
      validFrom: cert.validFrom,
      validTo: cert.validTo,
    };
  } catch {
    return null;
  }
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

function readCertificateDer(paths) {
  if (fs.existsSync(paths.certDerPath)) {
    try { return fs.readFileSync(paths.certDerPath); } catch {}
  }
  if (fs.existsSync(paths.certPath)) {
    try {
      const m = fs.readFileSync(paths.certPath, 'utf8').match(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/);
      if (m) return Buffer.from(m[1].replace(/\s+/g, ''), 'base64');
    } catch {}
  }
  return null;
}

function signingKeyInfo(appId, options = {}) {
  const paths = signingKeyPaths(appId, options);
  const keyExists = fs.existsSync(paths.keyPath);
  const certExists = fs.existsSync(paths.certPath) || fs.existsSync(paths.certDerPath);
  const certDer = readCertificateDer(paths);
  const fingerprint = certDer ? fingerprintSha256(certDer) : null;
  const details = certDer ? certificateDetailsFromDer(certDer) : null;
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
    details,
  };
}

function createSigningKey(appId, options = {}) {
  const details = normalizeCertificateDetails(options.details || {}, appId, configuredRsaKeySize(options.root));
  const key = ensureSigningKey(appId, { ...options, details });
  return { ...signingKeyInfo(appId, options), generated: key.generated, fingerprint: fingerprintSha256(key.certDer) };
}

function ensureSigningKey(appId, options = {}) {
  const { keyDir, keyPath, certPath, certDerPath } = signingKeyPaths(appId, options);
  const details = normalizeCertificateDetails(options.details || {}, appId, configuredRsaKeySize(options.root));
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
      certDer = createSelfSignedCert(privateKey, details, appId);
      fs.writeFileSync(certPath, derToPem(certDer));
      fs.writeFileSync(certDerPath, certDer);
      try { fs.chmodSync(certPath, 0o644); fs.chmodSync(certDerPath, 0o644); } catch {}
    }
  } else {
    const pair = crypto.generateKeyPairSync('rsa', { modulusLength: details.keySize });
    privateKey = pair.privateKey;
    certDer = createSelfSignedCert(privateKey, details, appId);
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

function deleteSigningKey(appId, options = {}) {
  const paths = signingKeyPaths(appId, options);
  const removed = [];
  for (const file of [paths.keyPath, paths.certPath, paths.certDerPath]) {
    if (fs.existsSync(file)) {
      fs.rmSync(file, { force: true });
      removed.push(file);
    }
  }
  return { ...signingKeyInfo(appId, options), deleted: removed.length > 0, removed };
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
  V2_SCHEME_ID, ALG_RSA_PKCS1_SHA256, RSA_KEY_SIZES, DEFAULT_RSA_KEY_SIZE, DEFAULT_VALIDITY_DAYS,
  configuredRsaKeySize, normalizeCertificateDetails, certificateDetailsFromDer, createSelfSignedCert,
  signingKeyPaths, signingKeyInfo, createSigningKey, ensureSigningKey, deleteSigningKey,
  signApkSections, verifyApkSections, apkContentDigest, buildSigningBlock, buildV2SignerValue, derToPem,
};
