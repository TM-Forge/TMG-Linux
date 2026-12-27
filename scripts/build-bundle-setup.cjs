#!/usr/bin/env node
// Build a TMR bundle installer (mode=bundle) from tmr-linux-setup /
// tmr-windows-setup.exe for TMS / TML / TMG application bundles.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

function usage() {
  console.error('usage: build_bundle_setup.cjs --template FILE --out FILE --name NAME --title TITLE --version VER --app-id ID --launcher FILE [--desktop-file FILE] [--icon-file FILE] [--icon-rgba FILE] [--studio NAME]');
  process.exit(2);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--') || i + 1 >= argv.length) usage();
    out[a.slice(2)] = argv[++i];
  }
  return out;
}

function sanitize(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function embeddedPackInfo(template) {
  if (template.length < 24) return { offset: 0, size: 0 };
  const footer = template.subarray(template.length - 24);
  if (footer.subarray(0, 8).toString('latin1') !== 'TMRPK1\0\0') return { offset: 0, size: 0 };
  const offset = Number(footer.readBigUInt64LE(8));
  const size = Number(footer.readBigUInt64LE(16));
  if (!Number.isFinite(offset) || !Number.isFinite(size) || offset + size + 24 > template.length) {
    return { offset: 0, size: 0 };
  }
  return { offset, size };
}

function buildBundleSetup({ template, name, title, version, appId, launcher, desktopFile, iconFile, iconRgba, iconWidth = 64, iconHeight = 64, studio }) {
  if (!template || !template.length) throw new Error('Bundle setup template is empty.');
  const pack = embeddedPackInfo(template);
  if (!pack.size) throw new Error('Bundle setup template has no embedded TMR setup UI pack.');
  const rawIcon = Buffer.isBuffer(iconRgba) && iconRgba.length >= iconWidth * iconHeight * 4 ? iconRgba : null;
  let configOffset = (template.length + 7) & ~7;
  let iconOffset = 0;
  let iconSize = 0;
  if (rawIcon) {
    iconOffset = configOffset;
    iconSize = iconWidth * iconHeight * 4;
    configOffset = (iconOffset + iconSize + 7) & ~7;
  }
  const lines = [
    'mode=bundle',
    'studioName=' + sanitize(studio || 'Time And Time Studio'),
    'name=' + sanitize(name),
    'title=' + sanitize(title || name),
    'exeName=' + sanitize(launcher),
    'appId=' + sanitize(appId || name),
    'versionName=' + sanitize(version || '1.0.0'),
    'launcher=' + sanitize(launcher),
  ];
  if (desktopFile) lines.push('desktopFile=' + sanitize(desktopFile));
  if (iconFile) lines.push('iconFile=' + sanitize(iconFile));
  lines.push('setupPackOffset=' + pack.offset);
  lines.push('setupPackSize=' + pack.size);
  if (rawIcon) {
    lines.push('iconOffset=' + iconOffset);
    lines.push('iconSize=' + iconSize);
    lines.push('iconWidth=' + iconWidth);
    lines.push('iconHeight=' + iconHeight);
  }
  lines.push('extraCount=0');
  lines.push('');
  const config = Buffer.from(lines.join('\n'), 'utf8');
  const footerOffset = configOffset + config.length;
  const out = Buffer.alloc(footerOffset + 48);
  template.copy(out, 0);
  if (rawIcon) rawIcon.copy(out, iconOffset, 0, iconSize);
  config.copy(out, configOffset);
  Buffer.from('TMRSU001', 'ascii').copy(out, footerOffset);
  out.writeBigUInt64LE(BigInt(configOffset), footerOffset + 8); // payload offset (unused for bundles)
  out.writeBigUInt64LE(0n, footerOffset + 16);                  // payload size
  out.writeBigUInt64LE(BigInt(configOffset), footerOffset + 24);
  out.writeBigUInt64LE(BigInt(config.length), footerOffset + 32);
  return out;
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.template || !args.out || !args.name || !args.title || !args['app-id'] || !args.launcher) usage();
  const template = fs.readFileSync(path.resolve(args.template));
  const out = buildBundleSetup({
    template,
    name: args.name,
    title: args.title,
    version: args.version,
    appId: args['app-id'],
    launcher: args.launcher,
    desktopFile: args['desktop-file'] || '',
    iconFile: args['icon-file'] || '',
    iconRgba: args['icon-rgba'] ? fs.readFileSync(path.resolve(args['icon-rgba'])) : null,
    studio: args.studio || '',
  });
  fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
  fs.writeFileSync(path.resolve(args.out), out);
  try { fs.chmodSync(path.resolve(args.out), 0o755); } catch {}
  console.log(`bundle setup: ${args.out} (${out.length} bytes)`);
}

module.exports = { buildBundleSetup, embeddedPackInfo };
