'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { handleRequest } = require('../server/router');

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
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(base, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
    if (previousKeyDir === undefined) delete process.env.TMR_ANDROID_KEY_DIR; else process.env.TMR_ANDROID_KEY_DIR = previousKeyDir;
  }
});
