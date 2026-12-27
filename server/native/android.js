// Owner: Time And Time Studio
// Android APK export: patch the TMR template APK, add game pack, sign v2.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { readZip, buildAlignedZipSections } = require('./zip');
const { patchManifest, dumpManifest } = require('./axml');
const { ensureSigningKey, signApkSections, verifyApkSections } = require('./apksign');
const { androidIconMap, ANDROID_DENSITIES } = require('./icon');

function listAbis(entries) {
  const abis = [];
  for (const e of entries) {
    const m = /^lib\/([^/]+)\/libtmr\.so$/.exec(e.name);
    if (m && !abis.includes(m[1])) abis.push(m[1]);
  }
  return abis;
}

function exportAndroid(ctx) {
  const { root, outDir, name, config, pack, runtimeDir, options, log } = ctx;
  if (!config.icon) {
    throw new Error('Android export requires a launcher icon: add icon.png to the project root or set native.icon in Project Settings.');
  }
  const templatePath = options.templatePath
    ? path.resolve(options.templatePath)
    : path.join(runtimeDir, 'tmr-android-template.apk');
  if (!fs.existsSync(templatePath)) {
    throw new Error(`Android template APK is missing: ${templatePath}. Run scripts/fetch_tmr.sh to fetch TMR ${options.version || ''}, or set TMR_RUNTIME_DIR.`);
  }
  log('Reading Android template APK...');
  const templateBuf = fs.readFileSync(templatePath);
  let entries;
  try { entries = readZip(templateBuf); }
  catch (err) { throw new Error('Invalid Android template APK: ' + err.message); }

  const soEntries = entries.filter(e => /^lib\/[^/]+\/libtmr\.so$/.test(e.name));
  if (soEntries.length === 0) throw new Error('Android template APK has no lib/<abi>/libtmr.so runtime');

  const manifestEntry = entries.find(e => e.name === 'AndroidManifest.xml');
  if (!manifestEntry) throw new Error('Android template APK has no AndroidManifest.xml');
  log('Patching AndroidManifest.xml for ' + config.appId + ' (' + config.versionName + '/' + config.versionCode + ')');
  let patchedManifest;
  try {
    patchedManifest = patchManifest(manifestEntry.data, {
      packageName: config.appId,
      versionCode: config.versionCode,
      versionName: config.versionName,
      label: config.title,
      orientation: config.orientation,
    });
  } catch (err) {
    throw new Error('Failed to patch Android manifest: ' + err.message);
  }
  const check = dumpManifest(patchedManifest);
  const rootEl = check.elements.find(e => e.name === 'manifest');
  const pkgAttr = rootEl && rootEl.attrs.find(a => a.name === 'package' && !a.ns);
  if (!pkgAttr || pkgAttr.data !== config.appId) throw new Error('Patched Android manifest failed self-check');

  const finalEntries = [];
  for (const e of entries) {
    if (e.name.startsWith('META-INF/')) continue; // old JAR signatures are not used
    if (e.name === 'AndroidManifest.xml') {
      finalEntries.push({ name: e.name, data: patchedManifest, align: 4 });
    } else if (e.name === 'assets/game.tmpk') {
      continue;
    } else if (/^lib\/[^/]+\/libtmr\.so$/.test(e.name)) {
      finalEntries.push({ name: e.name, data: e.data, align: 16384 });
    } else {
      finalEntries.push({ name: e.name, data: e.data, align: 4 });
    }
  }
  finalEntries.push({ name: 'assets/game.tmpk', data: pack, align: 4 });
  if (config.icon) {
    const iconAbs = path.resolve(ctx.project, config.icon);
    if (!fs.existsSync(iconAbs)) throw new Error('native.icon not found: ' + config.icon);
    const icon = fs.readFileSync(iconAbs);
    if (icon.length < 8 || icon[0] !== 0x89 || icon[1] !== 0x50 || icon[2] !== 0x4e || icon[3] !== 0x47) {
      throw new Error('native.icon must be a valid PNG file');
    }
    const icons = androidIconMap(icon);
    const seen = new Set();
    for (const entry of finalEntries) {
      const match = /^res\/mipmap-([a-z]+)(?:-v\d+)?\/ic_launcher\.png$/.exec(entry.name);
      if (!match) continue;
      const density = icons.has(match[1]) ? match[1] : 'xxxhdpi';
      entry.data = icons.get(density).png;
      seen.add(density);
      log(`Converted Android launcher icon ${entry.name} (${ANDROID_DENSITIES[density]}px)`);
    }
    for (const [density, entry] of icons) {
      if (seen.has(density)) continue;
      finalEntries.push({ name: `res/mipmap-${density}-v4/ic_launcher.png`, data: entry.png, align: 4 });
      log(`Added Android launcher icon res/mipmap-${density}-v4/ic_launcher.png (${entry.size}px)`);
    }
  }
  // Ensure deterministic central directory order while preserving manifest/libs first.
  log('Signing APK (v2 scheme, key ' + path.basename(ensureSafeKeyPath(config.appId, options)) + ')...');
  const key = ensureSigningKey(config.appId, { keyDir: options.keyDir });
  if (key.generated) {
    log('Generated new Android signing key: ' + key.keyPath);
  }
  log('Android signing key: ' + key.keyPath + ' — back up this directory; losing it prevents updating installed apps.');
  const sections = buildAlignedZipSections(finalEntries);
  const apk = signApkSections(sections, key);
  const verify = verifyApkSections(apk, key);
  if (!verify.ok) throw new Error('APK signing self-check failed: ' + verify.reason);
  const target = path.join(outDir, name + '.apk');
  fs.writeFileSync(target, apk);
  log(`Built ${path.basename(target)} (${apk.length} bytes, ABIs: ${listAbis(finalEntries).join(', ')})`);
  return {
    platform: 'android',
    name,
    config,
    directory: outDir,
    executable: target,
    apk: target,
    archive: null,
    size: apk.length,
    abis: listAbis(finalEntries),
    signingKey: key.keyPath,
  };
}

function ensureSafeKeyPath(appId, options) {
  return path.join(options.keyDir || process.env.TMR_ANDROID_KEY_DIR || '', String(appId).replace(/[^A-Za-z0-9._-]+/g, '_') + '.key.pem');
}

module.exports = { exportAndroid };
