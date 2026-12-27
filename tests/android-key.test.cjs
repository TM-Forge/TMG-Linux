'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { handleRequest } = require('../server/router');
const apksign = require('../server/native/apksign');

test('TMG Android signing key API generates key + certificate files without Java', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-android-key-'));
  const project = path.join(base, 'game');
  const keyDir = path.join(base, 'keys');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'game.tsl'), 'fps(60)\n');
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({
    exclude: [],
    native: { appId: 'com.example.keytest', title: 'Key Test' },
  }));
  const previousHome = process.env.TMG_HOME;
  const previousKeyDir = process.env.TMR_ANDROID_KEY_DIR;
  process.env.TMG_HOME = path.join(base, 'state');
  process.env.TMR_ANDROID_KEY_DIR = keyDir;
  const server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = (pathname) => fetch(origin + pathname);
  const post = (pathname, body) => fetch(origin + pathname, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const del = (pathname, body) => fetch(origin + pathname, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    let response = await get('/api/native/android-key?project=' + encodeURIComponent(project));
    assert.equal(response.status, 403, 'requires an open project');
    assert.ok((await post('/api/project/open', { path: project })).ok);

    response = await get('/api/native/android-key?project=' + encodeURIComponent(project));
    assert.equal(response.status, 200);
    let info = await response.json();
    assert.equal(info.appId, 'com.example.keytest');
    assert.equal(info.ready, false);
    assert.equal(info.keyExists, false);
    assert.equal(info.fingerprint, null);
    assert.equal(info.keyDir, keyDir);
    assert.ok(info.keyPath.endsWith('com.example.keytest.key.pem'));
    assert.ok(info.certPath.endsWith('com.example.keytest.cert.pem'));
    assert.ok(info.certDerPath.endsWith('com.example.keytest.cert.der'));

    response = await post('/api/native/android-key', { project, appId: 'bad id' });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /appId/);

    response = await post('/api/native/android-key', { project });
    assert.equal(response.status, 200);
    info = await response.json();
    assert.equal(info.generated, true);
    assert.equal(info.ready, true);
    assert.equal(info.keyExists, true);
    assert.equal(info.certExists, true);
    assert.match(info.fingerprint, /^[0-9a-f]{64}$/);
    for (const file of [info.keyPath, info.certPath, info.certDerPath]) assert.ok(fs.existsSync(file), 'created ' + file);
    assert.equal(fs.readFileSync(info.keyPath, 'utf8').includes('BEGIN PRIVATE KEY'), true);
    assert.equal(fs.readFileSync(info.certPath, 'utf8').includes('BEGIN CERTIFICATE'), true);
    const der = fs.readFileSync(info.certDerPath);
    assert.equal(der[0], 0x30, 'certificate DER starts with SEQUENCE');
    assert.equal((fs.statSync(info.keyPath).mode & 0o777), 0o600, 'private key is mode 0600');
    const keyBefore = fs.readFileSync(info.keyPath, 'utf8');

    // Calling again reuses the existing key and returns the same fingerprint.
    const fingerprint = info.fingerprint;
    response = await post('/api/native/android-key', { project });
    assert.equal(response.status, 200);
    const again = await response.json();
    assert.equal(again.generated, false);
    assert.equal(again.ready, true);
    assert.equal(again.fingerprint, fingerprint);
    assert.equal(fs.readFileSync(again.keyPath, 'utf8'), keyBefore);

    // A different App ID gets its own key files.
    response = await post('/api/native/android-key', { project, appId: 'com.example.second' });
    const second = await response.json();
    assert.equal(second.appId, 'com.example.second');
    assert.equal(second.generated, true);
    assert.notEqual(second.fingerprint, fingerprint);
    assert.notEqual(second.keyPath, info.keyPath);

    // GET with an explicit App ID reports that key as ready.
    response = await get('/api/native/android-key?project=' + encodeURIComponent(project) + '&appId=com.example.second');
    assert.equal((await response.json()).ready, true);

    // Subject fields and validity are configurable. RSA key size comes from
    // ANDROID_RSA_BITS in build-settings.conf, and serial is always random;
    // client-supplied keySize/serial values must not override them.
    const customAppId = 'com.example.custom';
    for (const [details, pattern] of [
      [{ countryName: 'THA' }, /Country code/],
      [{ validityDays: 0 }, /Validity/],
      [{ commonName: 'bad\nname' }, /control characters/],
      [{ emailAddress: 'not-an-email' }, /Email/],
    ]) {
      response = await post('/api/native/android-key', { project, appId: customAppId, details });
      assert.equal(response.status, 400, 'rejects invalid signing details: ' + JSON.stringify(details));
      assert.match((await response.json()).error, pattern);
    }
    const builtRsaBits = apksign.configuredRsaKeySize();
    const customDetails = {
      commonName: 'My Signing Key',
      organizationName: 'Time And Time Studio',
      organizationalUnit: 'Games',
      localityName: 'Bangkok',
      stateOrProvinceName: 'Bangkok',
      countryName: 'th',
      emailAddress: 'dev@example.com',
      keySize: 4096,
      validityDays: 1234,
      serial: '0A1B2C3D4E5F',
    };
    response = await post('/api/native/android-key', { project, appId: customAppId, details: customDetails });
    assert.equal(response.status, 200);
    const custom = await response.json();
    assert.equal(custom.generated, true);
    assert.equal(custom.ready, true);
    assert.equal(custom.details.commonName, 'My Signing Key');
    assert.equal(custom.details.organizationName, 'Time And Time Studio');
    assert.equal(custom.details.organizationalUnit, 'Games');
    assert.equal(custom.details.localityName, 'Bangkok');
    assert.equal(custom.details.stateOrProvinceName, 'Bangkok');
    assert.equal(custom.details.countryName, 'TH');
    assert.equal(custom.details.emailAddress, 'dev@example.com');
    assert.equal(custom.details.keySize, builtRsaBits);
    assert.equal(custom.details.validityDays, 1234);
    assert.equal(custom.details.serial, undefined);
    const customCert = new crypto.X509Certificate(fs.readFileSync(custom.certDerPath));
    assert.match(customCert.subject, /CN=My Signing Key/);
    assert.match(customCert.subject, /O=Time And Time Studio/);
    assert.match(customCert.subject, /OU=Games/);
    assert.match(customCert.subject, /L=Bangkok/);
    assert.match(customCert.subject, /ST=Bangkok/);
    assert.match(customCert.subject, /C=TH/);
    assert.match(customCert.subject, /emailAddress=dev@example\.com/);
    assert.equal(customCert.publicKey.asymmetricKeyDetails.modulusLength, builtRsaBits);
    assert.notEqual(customCert.serialNumber.toLowerCase(), '0a1b2c3d4e5f');
    assert.ok(BigInt('0x' + customCert.serialNumber) > 0n, 'certificate serial is a random positive integer');
    assert.ok(customCert.verify(customCert.publicKey), 'custom certificate is valid and self-signed');
    const customValidDays = Math.round((new Date(customCert.validTo) - new Date(customCert.validFrom)) / 86400000);
    assert.equal(customValidDays, 1234);

    // Delete removes key/certificate/DER and allows recreating with new details.
    response = await get('/api/native/android-key?project=' + encodeURIComponent(project) + '&appId=' + customAppId);
    assert.equal((await response.json()).details.commonName, 'My Signing Key');
    response = await del('/api/native/android-key', { project, appId: customAppId });
    assert.equal(response.status, 200);
    const deleted = await response.json();
    assert.equal(deleted.deleted, true);
    assert.equal(deleted.ready, false);
    assert.equal(deleted.keyExists, false);
    assert.equal(deleted.certExists, false);
    assert.equal(deleted.fingerprint, null);
    assert.equal(deleted.details, null);
    assert.equal(deleted.removed.length, 3);
    for (const file of [custom.keyPath, custom.certPath, custom.certDerPath]) assert.equal(fs.existsSync(file), false, 'deleted ' + file);
    response = await del('/api/native/android-key', { project, appId: customAppId });
    assert.equal((await response.json()).deleted, false, 'deleting a missing key is a safe no-op');
    response = await post('/api/native/android-key', {
      project,
      appId: customAppId,
      details: { commonName: 'Recreated Key', validityDays: 30, countryName: 'US' },
    });
    assert.equal(response.status, 200);
    const recreated = await response.json();
    assert.equal(recreated.generated, true);
    assert.equal(recreated.ready, true);
    assert.notEqual(recreated.fingerprint, custom.fingerprint);
    assert.equal(recreated.details.commonName, 'Recreated Key');
    assert.equal(recreated.details.keySize, builtRsaBits);
    assert.equal(recreated.details.validityDays, 30);
    assert.equal(recreated.details.countryName, 'US');
    assert.equal(recreated.details.organizationName, '', 'fields omitted on recreate are not inherited from the old certificate');
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(base, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
    if (previousKeyDir === undefined) delete process.env.TMR_ANDROID_KEY_DIR; else process.env.TMR_ANDROID_KEY_DIR = previousKeyDir;
  }
});


test('RSA key size is read from ANDROID_RSA_BITS in build-settings.conf', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-android-bits-'));
  const keyDir = path.join(base, 'keys');
  try {
    fs.writeFileSync(path.join(base, 'build-settings.conf'), 'APP_VERSION=1.0.0\nANDROID_RSA_BITS=3072\n');
    assert.equal(apksign.configuredRsaKeySize(base), 3072);
    const key = apksign.createSigningKey('com.example.bits', { keyDir, root: base });
    assert.equal(key.details.keySize, 3072);
    const cert = new crypto.X509Certificate(fs.readFileSync(key.certDerPath));
    assert.equal(cert.publicKey.asymmetricKeyDetails.modulusLength, 3072);

    fs.writeFileSync(path.join(base, 'build-settings.conf'), 'ANDROID_RSA_BITS=1024\n');
    assert.throws(() => apksign.configuredRsaKeySize(base), /ANDROID_RSA_BITS/);

    fs.writeFileSync(path.join(base, 'build-settings.conf'), 'APP_VERSION=1.0.0\n');
    assert.equal(apksign.configuredRsaKeySize(base), 2048);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
