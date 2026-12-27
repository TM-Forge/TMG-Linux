// Minimal USTAR .tar.gz writer using node:zlib only (no external tar).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

function octal(value, width) {
  const text = value.toString(8);
  if (text.length > width - 1) throw new Error('tar field overflow');
  return text.padStart(width - 1, '0') + '\0';
}

function header(name, size, mode, mtime) {
  const block = Buffer.alloc(512, 0);
  let base = name;
  let prefix = '';
  if (Buffer.byteLength(name) > 100) {
    const slash = name.lastIndexOf('/', name.length - 1);
    prefix = name.slice(0, slash);
    base = name.slice(slash + 1);
    if (Buffer.byteLength(prefix) > 155 || Buffer.byteLength(base) > 100) throw new Error('tar path too long');
  }
  block.write(base, 0, 100, 'utf8');
  block.write(octal(mode & 0o7777, 8), 100, 8, 'ascii');
  block.write(octal(0, 8), 108, 8, 'ascii');
  block.write(octal(0, 8), 116, 8, 'ascii');
  block.write(octal(size, 12), 124, 12, 'ascii');
  block.write(octal(mtime, 12), 136, 12, 'ascii');
  block.write('        ', 148, 8, 'ascii');
  block[156] = 0x30;
  block.write('ustar\0', 257, 6, 'ascii');
  block.write('00', 263, 2, 'ascii');
  block.write(prefix, 345, 155, 'utf8');
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(octal(sum, 8), 148, 8, 'ascii');
  return block;
}

function listEntries(root, rootName) {
  const entries = [];
  function walk(dir, rel) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      const name = rel ? rel + '/' + entry.name : entry.name;
      if (entry.isDirectory()) {
        entries.push({ full, name, dir: true });
        walk(full, name);
      } else if (entry.isFile()) {
        entries.push({ full, name, dir: false });
      }
    }
  }
  walk(root, rootName);
  return entries;
}

function createTarGz(sourceDir, archivePath, rootName) {
  const parts = [];
  for (const entry of listEntries(sourceDir, rootName)) {
    const stat = fs.statSync(entry.full);
    if (entry.dir) {
      parts.push(header(entry.name + '/', 0, 0o755, Math.floor(stat.mtimeMs / 1000)));
      continue;
    }
    const data = fs.readFileSync(entry.full);
    const base = path.basename(entry.full);
    const executable = ((stat.mode & 0o111) !== 0) || base === 'tma' || base === 'node' ||
      base === 'node-linux' || base.endsWith('.sh');
    parts.push(header(entry.name, data.length, executable ? 0o755 : 0o644, Math.floor(stat.mtimeMs / 1000)));
    parts.push(data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) parts.push(Buffer.alloc(pad, 0));
  }
  parts.push(Buffer.alloc(1024, 0));
  fs.mkdirSync(path.dirname(archivePath), { recursive: true });
  fs.writeFileSync(archivePath, zlib.gzipSync(Buffer.concat(parts), { level: 9 }));
  return archivePath;
}

module.exports = { createTarGz };
