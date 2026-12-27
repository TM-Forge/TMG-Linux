// Owner: Time And Time Studio
// Native single-file export for TSL projects (Linux Wayland / Windows / Android).
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const tslb = require('./tslb');
const tmpk = require('./tmpk');
const pe = require('./pe');
const { iconPngAtSize, decodeIcon, resizeSquareRgba } = require('./icon');
const { DEFAULT_STUDIO_NAME, validateStudioName, shellQuote, powershellQuote } = require('./studio');
const { sanitizeName } = require('../game-export');

const FOOTER_MAGIC = Buffer.from([0x54, 0x4d, 0x52, 0x50, 0x4b, 0x31, 0x00, 0x00]); // "TMRPK1\0\0"
const FOOTER_SIZE = 24;

function getRoot(options = {}) {
  return options.root ? path.resolve(options.root) : path.resolve(__dirname, '..', '..');
}

function readRuntimeVersion(root) {
  try {
    const conf = path.join(root, 'build-settings.conf');
    if (fs.existsSync(conf)) {
      for (const raw of fs.readFileSync(conf, 'utf8').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#') || !line.includes('=')) continue;
        const index = line.indexOf('=');
        const key = line.slice(0, index).trim();
        if (key !== 'RUNTIME_VERSION' && key !== 'TMR_VERSION') continue;
        const value = line.slice(index + 1).split('#')[0].trim();
        if (value) return value;
      }
    }
  } catch {}
  const file = path.join(root, 'RUNTIME_VERSION');
  if (!fs.existsSync(file)) return null;
  const value = fs.readFileSync(file, 'utf8').trim();
  return value || null;
}

function resolveRuntimeDir(root, options = {}) {
  if (options.runtimeDir) return path.resolve(options.runtimeDir);
  if (process.env.TMR_RUNTIME_DIR) return path.resolve(process.env.TMR_RUNTIME_DIR);
  const version = readRuntimeVersion(root) || '0.1.0';
  return path.join(root, 'runtimes', version);
}

function loadNativeConfig(projectDir, options = {}) {
  const project = path.resolve(projectDir);
  let cfg = {};
  const cfgPath = path.join(project, '.tmeconfig');
  if (fs.existsSync(cfgPath)) {
    try { cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); }
    catch (err) { throw new Error('Invalid .tmeconfig JSON: ' + err.message); }
  }
  const native = (cfg && typeof cfg.native === 'object' && cfg.native) ? cfg.native : {};
  const errors = [];
  const checkString = (key, fallback) => {
    if (native[key] === undefined || native[key] === null) return fallback;
    if (typeof native[key] !== 'string') { errors.push(`native.${key} must be a string`); return fallback; }
    return native[key].trim();
  };
  const title = checkString('title', path.basename(project)) || path.basename(project);
  const studioNameRaw = checkString('studioName', '');
  let studioName = DEFAULT_STUDIO_NAME;
  if (studioNameRaw) {
    const studioCheck = validateStudioName(studioNameRaw);
    if (!studioCheck.ok) errors.push(studioCheck.error);
    else studioName = studioCheck.name;
  }
  const appIdRaw = checkString('appId', '');
  const versionName = checkString('versionName', '1.0.0') || '1.0.0';
  const orientation = checkString('orientation', 'landscape') || 'landscape';
  if (!['landscape', 'portrait'].includes(orientation)) errors.push('native.orientation must be "landscape" or "portrait"');
  let versionCode = 1;
  if (native.versionCode !== undefined && native.versionCode !== null) {
    if (!Number.isInteger(native.versionCode) || native.versionCode < 1) errors.push('native.versionCode must be a positive integer');
    else versionCode = native.versionCode;
  }
  let width = 1280, height = 720;
  if (native.width !== undefined && native.width !== null) {
    if (!Number.isInteger(native.width) || native.width < 1 || native.width > 16384) errors.push('native.width must be an integer between 1 and 16384');
    else width = native.width;
  }
  if (native.height !== undefined && native.height !== null) {
    if (!Number.isInteger(native.height) || native.height < 1 || native.height > 16384) errors.push('native.height must be an integer between 1 and 16384');
    else height = native.height;
  }
  let icon = checkString('icon', '');
  if (!icon) {
    const rootIcon = path.join(project, 'icon.png');
    if (fs.existsSync(rootIcon) && fs.statSync(rootIcon).isFile()) icon = 'icon.png';
  }
  if (icon) {
    if (!icon.toLowerCase().endsWith('.png')) errors.push('native.icon must reference a .png file');
    else {
      const iconPath = path.resolve(project, icon);
      if (!iconPath.startsWith(project + path.sep) || !fs.existsSync(iconPath) || !fs.statSync(iconPath).isFile()) {
        errors.push(`native.icon not found in project: ${icon}`);
      } else {
        const head = Buffer.alloc(8);
        const fd = fs.openSync(iconPath, 'r');
        try { fs.readSync(fd, head, 0, 8, 0); } finally { fs.closeSync(fd); }
        if (!head.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
          errors.push(`native.icon must be a valid PNG file: ${icon}`);
        }
      }
    }
  }
  const slug = sanitizeName(title || path.basename(project)).toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || 'game';
  let appId = appIdRaw || `com.tmgstudio.${slug.replace(/[^a-z0-9_]/g, '_').replace(/^([0-9])/, '_$1')}`;
  if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(appId)) {
    if (appIdRaw) errors.push('native.appId must be a valid reverse-domain package name (for example com.example.mygame)');
    else appId = 'com.tmgstudio.game';
  }
  if (errors.length) throw new Error('Invalid native config:\n' + errors.map(e => '  - ' + e).join('\n'));
  return { title, studioName, appId, versionName, versionCode, icon: icon || null, width, height, orientation };
}

function validateNativeSettings(projectDir, input) {
  const project = path.resolve(projectDir);
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Native settings must be an object.');
  }
  const out = {};
  const errors = [];
  const checkString = (key) => {
    if (input[key] === undefined || input[key] === null) return '';
    if (typeof input[key] !== 'string') { errors.push(`native.${key} must be a string`); return ''; }
    return input[key].trim();
  };
  const title = checkString('title');
  if (title) out.title = title;
  const studioName = checkString('studioName');
  if (studioName) {
    const studioCheck = validateStudioName(studioName);
    if (!studioCheck.ok) errors.push(studioCheck.error);
    else out.studioName = studioCheck.name;
  }
  const appId = checkString('appId');
  if (appId) {
    if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(appId)) {
      errors.push('native.appId must be a valid reverse-domain package name (for example com.example.mygame)');
    } else out.appId = appId;
  }
  const versionName = checkString('versionName');
  if (versionName) out.versionName = versionName;
  const orientation = checkString('orientation');
  if (orientation) {
    if (!['landscape', 'portrait'].includes(orientation)) errors.push('native.orientation must be "landscape" or "portrait"');
    else out.orientation = orientation;
  }
  for (const key of ['versionCode', 'width', 'height']) {
    if (input[key] === undefined || input[key] === null || input[key] === '') continue;
    const value = typeof input[key] === 'number' ? input[key] : Number(String(input[key]).trim());
    if (!Number.isInteger(value) || value < 1 || (key !== 'versionCode' && value > 16384)) {
      if (key === 'versionCode') errors.push('native.versionCode must be a positive integer');
      else errors.push(`native.${key} must be an integer between 1 and 16384`);
    } else out[key] = value;
  }
  if (input.icon !== undefined && input.icon !== null) {
    const icon = checkString('icon');
    if (icon) {
      if (!icon.toLowerCase().endsWith('.png')) {
        errors.push('native.icon must reference a .png file');
      } else {
        const iconPath = path.resolve(project, icon);
        if (!iconPath.startsWith(project + path.sep) || !fs.existsSync(iconPath) || !fs.statSync(iconPath).isFile()) {
          errors.push(`native.icon not found in project: ${icon}`);
        } else {
          const head = Buffer.alloc(8);
          const fd = fs.openSync(iconPath, 'r');
          try { fs.readSync(fd, head, 0, 8, 0); } finally { fs.closeSync(fd); }
          if (!head.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
            errors.push(`native.icon must be a valid PNG file: ${icon}`);
          } else out.icon = icon;
        }
      }
    }
  }
  if (errors.length) throw new Error('Invalid native settings:\n' + errors.map(e => '  - ' + e).join('\n'));
  return out;
}

function buildLinuxInstallScript({ name, title, appId, execName, hasIcon, studioName }) {
  const templatePath = path.join(__dirname, 'linux-install.sh');
  let script = fs.readFileSync(templatePath, 'utf8');
  const replacements = {
    '@APP_NAME@': shellQuote(name),
    '@APP_TITLE@': shellQuote(String(title || name).replace(/[\r\n]+/g, ' ')),
    '@APP_ID@': shellQuote(appId),
    '@EXEC_NAME@': shellQuote(execName),
    '@ICON_SOURCE@': shellQuote(hasIcon ? 'icon.png' : ''),
    '@STUDIO_NAME@': shellQuote(studioName || DEFAULT_STUDIO_NAME),
  };
  for (const [token, value] of Object.entries(replacements)) script = script.split(token).join(value);
  return script.replace(/\r\n/g, '\n');
}

const SETUP_MAGIC = Buffer.from('TMRSU001', 'ascii');
const SETUP_FOOTER_SIZE = 48;
const WINDOWS_VULKAN_COMPANIONS = ['vulkan-1.dll', 'vk_swiftshader.dll', 'vk_swiftshader_icd.json'];

function findWindowsCompanionDir(root, runtimeDir, options = {}) {
  const candidates = [];
  if (options.windowsRuntimeDir) candidates.push(path.resolve(options.windowsRuntimeDir));
  candidates.push(path.join(root, 'tma-windows'), root, runtimeDir);
  for (const dir of candidates) {
    if (!dir) continue;
    if (WINDOWS_VULKAN_COMPANIONS.every((file) => fs.existsSync(path.join(dir, file)))) return dir;
  }
  return null;
}

function embeddedSetupPackInfo(template) {
  if (!template || template.length < 24) return { offset: 0, size: 0 };
  const footer = template.subarray(template.length - 24);
  if (footer.subarray(0, 8).toString('latin1') !== 'TMRPK1\0\0') return { offset: 0, size: 0 };
  const offset = Number(footer.readBigUInt64LE(8));
  const size = Number(footer.readBigUInt64LE(16));
  if (!Number.isFinite(offset) || !Number.isFinite(size) || offset + size + 24 > template.length) {
    return { offset: 0, size: 0 };
  }
  return { offset, size };
}

function setupIconRgba(iconBuffer, size = 64) {
  if (!iconBuffer) return null;
  try {
    const decoded = decodeIcon(iconBuffer);
    const data = resizeSquareRgba(decoded.data, decoded.width, decoded.height, size);
    return { data, width: size, height: size };
  } catch {
    return null;
  }
}

function buildSetupPackage({
  template, payload = Buffer.alloc(0), config, name, fileName,
  iconBuffer = null, extras = [], iconRgba = null, format = 'windows', setup = {},
}) {
  const packInfo = embeddedSetupPackInfo(template);
  let base = template;
  if (format === 'windows') {
    try {
      base = pe.addResources(template, {
        title: `${config.title || name} Setup`,
        versionName: config.versionName,
        fileName: `${name}-setup.exe`,
        iconPng: iconBuffer || null,
      });
    } catch (err) {
      // Older/small stubs may not have room for a new section; the appended
      // payload footer still works without the extra resources.
    }
  }
  const sanitize = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
  const mode = setup.mode === 'bundle' ? 'bundle' : 'game';
  const extraEntries = [];
  for (const extra of extras || []) {
    if (!extra || !extra.name || !Buffer.isBuffer(extra.data)) continue;
    const extraName = sanitize(extra.name);
    if (!extraName || /[\\/:*?"<>|]/.test(extraName) || extraName.includes('..')) continue;
    if (extraEntries.some((entry) => entry.name === extraName)) continue;
    extraEntries.push({ name: extraName, data: extra.data });
  }
  const rawIcon = iconRgba && Buffer.isBuffer(iconRgba.data) && iconRgba.width > 0 && iconRgba.height > 0
    ? { data: iconRgba.data, width: Math.floor(iconRgba.width), height: Math.floor(iconRgba.height) }
    : null;
  let cursor = (base.length + 7) & ~7;
  let iconOffset = 0;
  let iconSize = 0;
  if (rawIcon) {
    iconOffset = cursor;
    iconSize = rawIcon.data.length;
    cursor = (iconOffset + iconSize + 7) & ~7;
  }
  const payloadOffset = cursor;
  cursor = (payloadOffset + payload.length + 7) & ~7;
  const extraLayout = [];
  for (const entry of extraEntries) {
    const offset = (cursor + 7) & ~7;
    extraLayout.push({ name: entry.name, data: entry.data, offset, size: entry.data.length });
    cursor = offset + entry.data.length;
  }
  const configOffset = (cursor + 7) & ~7;
  const lines = [
    'studioName=' + sanitize(config.studioName || DEFAULT_STUDIO_NAME),
    'name=' + sanitize(name),
    'title=' + sanitize(config.title || name),
    'exeName=' + sanitize(fileName),
    'appId=' + sanitize(config.appId || ''),
    'versionName=' + sanitize(config.versionName || '1.0.0'),
    'mode=' + mode,
    'launcher=' + sanitize(setup.launcher || fileName),
  ];
  if (setup.desktopFile) lines.push('desktopFile=' + sanitize(setup.desktopFile));
  if (setup.iconFile) lines.push('iconFile=' + sanitize(setup.iconFile));
  if (setup.comment) lines.push('comment=' + sanitize(setup.comment));
  if (setup.genericName) lines.push('genericName=' + sanitize(setup.genericName));
  if (setup.categories) lines.push('categories=' + sanitize(setup.categories));
  lines.push('setupPackOffset=' + packInfo.offset);
  lines.push('setupPackSize=' + packInfo.size);
  if (rawIcon) {
    lines.push('iconOffset=' + iconOffset);
    lines.push('iconSize=' + iconSize);
    lines.push('iconWidth=' + rawIcon.width);
    lines.push('iconHeight=' + rawIcon.height);
  }
  lines.push('extraCount=' + extraLayout.length);
  extraLayout.forEach((entry, index) => {
    lines.push(`extra${index}Name=${entry.name}`);
    lines.push(`extra${index}Offset=${entry.offset}`);
    lines.push(`extra${index}Size=${entry.size}`);
  });
  lines.push('');
  const configBuf = Buffer.from(lines.join('\n'), 'utf8');
  const footerOffset = configOffset + configBuf.length;
  const out = Buffer.alloc(footerOffset + SETUP_FOOTER_SIZE);
  base.copy(out, 0);
  if (rawIcon) rawIcon.data.copy(out, iconOffset);
  if (payload.length) payload.copy(out, payloadOffset);
  for (const entry of extraLayout) entry.data.copy(out, entry.offset);
  configBuf.copy(out, configOffset);
  SETUP_MAGIC.copy(out, footerOffset);
  out.writeBigUInt64LE(BigInt(payloadOffset), footerOffset + 8);
  out.writeBigUInt64LE(BigInt(payload.length), footerOffset + 16);
  out.writeBigUInt64LE(BigInt(configOffset), footerOffset + 24);
  out.writeBigUInt64LE(BigInt(configBuf.length), footerOffset + 32);
  return out;
}

function buildWindowsSetupExe({ stub, gameExe, config, name, fileName, iconBuffer, extras = [] }) {
  return buildSetupPackage({
    template: stub,
    payload: gameExe,
    config,
    name,
    fileName,
    iconBuffer,
    extras,
    iconRgba: setupIconRgba(iconBuffer),
    format: 'windows',
    setup: { mode: 'game', launcher: fileName },
  });
}

function writeEmbeddedPack(binary, pack) {
  const aligned = (binary.length + 7) & ~7;
  const out = Buffer.alloc(aligned + pack.length + FOOTER_SIZE);
  binary.copy(out, 0);
  pack.copy(out, aligned);
  const footer = FOOTER_MAGIC;
  footer.copy(out, aligned + pack.length);
  out.writeBigUInt64LE(BigInt(aligned), aligned + pack.length + 8);
  out.writeBigUInt64LE(BigInt(pack.length), aligned + pack.length + 16);
  return out;
}

function exportNative(projectPath, platform, options = {}) {
  if (!projectPath) throw new Error('Project path is required.');
  platform = String(platform || '').toLowerCase();
  if (!['linux', 'windows', 'android'].includes(platform)) {
    throw new Error('Unsupported native export platform: ' + platform);
  }
  const project = path.resolve(projectPath);
  const root = getRoot(options);
  const log = typeof options.onLog === 'function' ? options.onLog : () => {};
  const config = loadNativeConfig(project, options);
  if (!config.icon) {
    throw new Error('Native export requires an icon: add icon.png to the project root or set native.icon in Project Settings.');
  }
  log('Validating TSL project...');
  let compiled;
  try {
    compiled = tslb.compileProject(project);
  } catch (err) {
    throw new Error(err.message);
  }
  const fontDir = options.fontDir
    ? path.resolve(options.fontDir)
    : path.join(root, 'TME', 'tme', 'templates', 'web', '_font');
  log('Packing assets and bytecode...');
  const pack = tmpk.packGame({
    projectDir: project,
    tslbBuffer: compiled.buffer,
    fontDir,
    config,
  });
  log(`Packed ${compiled.functions.length} function(s), ${pack.length} packed bytes`);

  const runtimeDir = resolveRuntimeDir(root, options);
  const name = sanitizeName(options.name || config.title || path.basename(project));
  const exportRoot = options.exportRoot ? path.resolve(options.exportRoot) : path.join(project, 'exports');
  const folderName = `${name}-${platform}-native`;
  const outDir = path.join(exportRoot, folderName);
  fs.mkdirSync(exportRoot, { recursive: true });
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  if (platform === 'linux' || platform === 'windows') {
    const templateName = platform === 'linux' ? 'tmr-linux' : 'tmr-windows.exe';
    const templatePath = options.templatePath
      ? path.resolve(options.templatePath)
      : path.join(runtimeDir, templateName);
    if (!fs.existsSync(templatePath)) {
      throw new Error(`Native runtime template is missing: ${templatePath}. Run scripts/fetch_tmr.sh to fetch TMR ${readRuntimeVersion(root) || ''}, or set TMR_RUNTIME_DIR.`);
    }
    let binary = fs.readFileSync(templatePath);
    const fileName = platform === 'windows' ? `${name}.exe` : name;
    if (platform === 'windows') {
      const iconPng = config.icon ? fs.readFileSync(path.resolve(project, config.icon)) : null;
      binary = pe.addResources(binary, {
        title: config.title,
        versionName: config.versionName,
        fileName,
        iconPng,
      });
      log('Added PE version resource' + (iconPng ? ' and launcher icon' : ''));
    }
    const output = writeEmbeddedPack(binary, pack);
    const target = path.join(outDir, fileName);
    fs.writeFileSync(target, output);
    if (platform === 'linux') {
      fs.chmodSync(target, 0o755);
      let hasIcon = false;
      let iconPng = null;
      if (config.icon) {
        iconPng = iconPngAtSize(fs.readFileSync(path.resolve(project, config.icon)), 256);
        fs.writeFileSync(path.join(outDir, 'icon.png'), iconPng);
        hasIcon = true;
      }
      const installScript = buildLinuxInstallScript({
        name,
        title: config.title,
        appId: config.appId,
        execName: fileName,
        hasIcon,
        studioName: config.studioName,
      });
      const installPath = path.join(outDir, 'install.sh');
      fs.writeFileSync(installPath, installScript, { mode: 0o755 });
      fs.chmodSync(installPath, 0o755);
      log(`Wrote install.sh (installs to ~/${config.studioName}/${name})`);

      const setupTemplatePath = options.linuxSetupTemplatePath
        ? path.resolve(options.linuxSetupTemplatePath)
        : path.join(runtimeDir, 'tmr-linux-setup');
      if (!fs.existsSync(setupTemplatePath)) {
        throw new Error(`Linux setup template is missing: ${setupTemplatePath}. Run scripts/fetch_tmr.sh to fetch TMR ${readRuntimeVersion(root) || ''}, or set TMR_RUNTIME_DIR.`);
      }
      const iconBuffer = config.icon ? fs.readFileSync(path.resolve(project, config.icon)) : null;
      const setupExtras = iconPng ? [{ name: 'icon.png', data: iconPng }] : [];
      const setupBin = buildSetupPackage({
        template: fs.readFileSync(setupTemplatePath),
        payload: output,
        config,
        name,
        fileName,
        iconBuffer,
        extras: setupExtras,
        iconRgba: setupIconRgba(iconBuffer),
        format: 'linux',
        setup: { mode: 'game', launcher: fileName, iconFile: iconPng ? 'icon.png' : '' },
      });
      const setupName = `${name}-setup`;
      const setupPath = path.join(outDir, setupName);
      fs.writeFileSync(setupPath, setupBin, { mode: 0o755 });
      fs.chmodSync(setupPath, 0o755);
      log(`Wrote ${setupName} (installs to ~/${config.studioName}/${name})`);
    } else {
      const setupTemplatePath = options.setupTemplatePath
        ? path.resolve(options.setupTemplatePath)
        : path.join(runtimeDir, 'tmr-windows-setup.exe');
      if (!fs.existsSync(setupTemplatePath)) {
        throw new Error(`Windows setup template is missing: ${setupTemplatePath}. Run scripts/fetch_tmr.sh to fetch TMR ${readRuntimeVersion(root) || ''}, or set TMR_RUNTIME_DIR.`);
      }
      const iconBuffer = config.icon ? fs.readFileSync(path.resolve(project, config.icon)) : null;
      const companionDir = findWindowsCompanionDir(root, runtimeDir, options);
      const companionExtras = [];
      if (companionDir) {
        for (const file of WINDOWS_VULKAN_COMPANIONS) {
          const data = fs.readFileSync(path.join(companionDir, file));
          fs.writeFileSync(path.join(outDir, file), data);
          companionExtras.push({ name: file, data });
        }
        log('Copied Windows Vulkan runtime files (vulkan-1.dll, vk_swiftshader.dll, vk_swiftshader_icd.json)');
      }
      const setupExe = buildWindowsSetupExe({
        stub: fs.readFileSync(setupTemplatePath),
        gameExe: output,
        config,
        name,
        fileName,
        iconBuffer,
        extras: companionExtras,
      });
      const setupName = `${name}-setup.exe`;
      fs.writeFileSync(path.join(outDir, setupName), setupExe);
      log(`Wrote ${setupName} (installs to %USERPROFILE%\\${config.studioName}\\${name})`);
    }
    log(`Embedded ${platform} runtime and game pack`);
    return {
      platform,
      name,
      config,
      directory: outDir,
      executable: target,
      archive: null,
      size: output.length,
    };
  }
  // Android export (APK template patching + signing) is implemented in android.js.
  const android = require('./android');
  return android.exportAndroid({
    project, root, outDir, name, config, pack, compiled,
    runtimeDir, options, log,
  });
}

module.exports = {
  exportNative, loadNativeConfig, validateNativeSettings, resolveRuntimeDir, readRuntimeVersion,
  writeEmbeddedPack, FOOTER_MAGIC, FOOTER_SIZE, DEFAULT_STUDIO_NAME,
  buildWindowsSetupExe, buildSetupPackage, SETUP_MAGIC, SETUP_FOOTER_SIZE,
};
