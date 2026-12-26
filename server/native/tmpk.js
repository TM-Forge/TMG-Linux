// Owner: Time And Time Studio
// TMPK asset packer: PNG decode + LZ, WAV parse + IMA ADPCM, baked Kanit font,
// and embedded game.tslb bytecode.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { decodePng } = require('./png');
const { compressLz, decompressLz } = require('./lz');
const { parseWav, encodeAdpcm, decodeAdpcm } = require('./adpcm');

const TMPK_MAGIC = 'TMPK';
const TMPK_VER = 1;
const TMPK_HEADER_SIZE = 16;
const TMPK_ENTRY_SIZE = 48;
const TYPE = { PNG: 1, WAV: 2, FONT: 3, TSLB: 4, CFG: 5 };
const FLAG_LZ = 1;

function fnv1a(buffer) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < buffer.length; i++) {
    h ^= buffer[i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function parseFontJs(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Invalid baked font JS');
  return JSON.parse(text.slice(start, end + 1));
}

function encodeFontTable(table) {
  const glyphs = Object.entries(table.glyphs || {}).map(([gid, g]) => ({ gid: Number(gid), g }))
    .sort((a, b) => a.gid - b.gid);
  const groups = Object.entries(table.groups || {});
  const headerSize = 4 + 4 * 7;
  let glyphBytes = glyphs.length * 16;
  const groupBuffers = [];
  for (const [key, run] of groups) {
    const keyBytes = Buffer.from(key, 'utf8');
    const buf = Buffer.alloc(2 + keyBytes.length + 2 + run.length * 28);
    let p = 0;
    buf.writeUInt16LE(keyBytes.length, p); p += 2;
    keyBytes.copy(buf, p); p += keyBytes.length;
    buf.writeUInt16LE(run.length, p); p += 2;
    for (const entry of run) {
      buf.writeUInt32LE(entry[0] >>> 0, p); p += 4;
      buf.writeDoubleLE(entry[1], p); p += 8;
      buf.writeDoubleLE(entry[2], p); p += 8;
      buf.writeDoubleLE(entry[3], p); p += 8;
    }
    groupBuffers.push(buf);
  }
  const groupTotal = groupBuffers.reduce((s, b) => s + b.length, 0);
  const out = Buffer.alloc(headerSize + glyphBytes + groupTotal);
  let p = 0;
  out.write('TFNT', 0, 'ascii'); p += 4;
  out.writeUInt32LE(table.size >>> 0, p); p += 4;
  out.writeUInt32LE(table.lineHeight >>> 0, p); p += 4;
  out.writeUInt32LE(table.baseline >>> 0, p); p += 4;
  out.writeUInt32LE(table.atlasWidth >>> 0, p); p += 4;
  out.writeUInt32LE(table.atlasHeight >>> 0, p); p += 4;
  out.writeUInt32LE(glyphs.length >>> 0, p); p += 4;
  out.writeUInt32LE(groups.length >>> 0, p); p += 4;
  for (const { gid, g } of glyphs) {
    const [ax, ay, w, h, left, top] = g;
    out.writeUInt32LE(gid >>> 0, p); p += 4;
    out.writeUInt16LE(ax & 0xffff, p); p += 2;
    out.writeUInt16LE(ay & 0xffff, p); p += 2;
    out.writeUInt16LE(w & 0xffff, p); p += 2;
    out.writeUInt16LE(h & 0xffff, p); p += 2;
    out.writeInt16LE(left, p); p += 2;
    out.writeInt16LE(top, p); p += 2;
  }
  for (const buf of groupBuffers) { buf.copy(out, p); p += buf.length; }
  return out;
}

function decodeFontTable(buffer) {
  if (buffer.toString('ascii', 0, 4) !== 'TFNT') throw new Error('Invalid font table magic');
  let p = 4;
  const size = buffer.readUInt32LE(p); p += 4;
  const lineHeight = buffer.readUInt32LE(p); p += 4;
  const baseline = buffer.readUInt32LE(p); p += 4;
  const atlasWidth = buffer.readUInt32LE(p); p += 4;
  const atlasHeight = buffer.readUInt32LE(p); p += 4;
  const glyphCount = buffer.readUInt32LE(p); p += 4;
  const groupCount = buffer.readUInt32LE(p); p += 4;
  const glyphs = {};
  for (let i = 0; i < glyphCount; i++) {
    const gid = buffer.readUInt32LE(p); p += 4;
    const ax = buffer.readUInt16LE(p); p += 2;
    const ay = buffer.readUInt16LE(p); p += 2;
    const w = buffer.readUInt16LE(p); p += 2;
    const h = buffer.readUInt16LE(p); p += 2;
    const left = buffer.readInt16LE(p); p += 2;
    const top = buffer.readInt16LE(p); p += 2;
    glyphs[String(gid)] = [ax, ay, w, h, left, top];
  }
  const groups = {};
  for (let i = 0; i < groupCount; i++) {
    const keyLen = buffer.readUInt16LE(p); p += 2;
    const key = buffer.toString('utf8', p, p + keyLen); p += keyLen;
    const runLen = buffer.readUInt16LE(p); p += 2;
    const run = [];
    for (let j = 0; j < runLen; j++) {
      const gid = buffer.readUInt32LE(p); p += 4;
      const adv = buffer.readDoubleLE(p); p += 8;
      const xoff = buffer.readDoubleLE(p); p += 8;
      const yoff = buffer.readDoubleLE(p); p += 8;
      run.push([gid, adv, xoff, yoff]);
    }
    groups[key] = run;
  }
  return { size, lineHeight, baseline, atlasWidth, atlasHeight, glyphs, groups };
}

function loadExclude(projectDir) {
  const cfg = path.join(projectDir, '.tmeconfig');
  if (!fs.existsSync(cfg)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(cfg, 'utf8'));
    return Array.isArray(data.exclude) ? data.exclude.map(e => String(e).replace(/\\/g, '/').replace(/\/+$/, '')) : [];
  } catch { return []; }
}

function collectAssetFiles(projectDir, exclude = []) {
  const root = path.resolve(projectDir);
  const files = [];
  function isExcluded(rel) {
    const parts = rel.split('/');
    if (parts.some(p => p.startsWith('.') || p === 'node_modules' || p === 'dist' || p === 'exports')) return true;
    if (parts[0] === 'TME' || parts[0] === 'TSL' || parts[0] === '_font' || parts[0] === 'sound') return true;
    return exclude.some(entry => rel === entry || rel.startsWith(entry + '/'));
  }
  function scan(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (isExcluded(rel)) continue;
      if (entry.isDirectory()) scan(full);
      else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (ext === '.png' || ext === '.wav') files.push({ full, rel });
      }
    }
  }
  scan(root);
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  return files;
}

function packEntries(entries) {
  // entries: { path, type, width, height, aux, data, originalData }
  const count = entries.length;
  const pathBuffers = entries.map(e => Buffer.from(e.path, 'utf8'));
  let tableEnd = TMPK_HEADER_SIZE + count * TMPK_ENTRY_SIZE;
  const pathOffsets = [];
  let cursor = tableEnd;
  for (const pb of pathBuffers) { pathOffsets.push(cursor); cursor += pb.length; }
  let dataOffset = (cursor + 7) & ~7;
  const encoded = entries.map((e, i) => {
    const raw = e.originalData || e.data;
    const originalSize = raw.length;
    const stored = e.compressed ? compressLz(raw) : raw;
    const flags = e.compressed ? FLAG_LZ : 0;
    const offset = dataOffset;
    dataOffset = (dataOffset + stored.length + 7) & ~7;
    return { entry: e, pathOffset: pathOffsets[i], pathLen: pathBuffers[i].length, stored, offset, originalSize, flags };
  });
  const out = Buffer.alloc(dataOffset);
  out.write(TMPK_MAGIC, 0, 'ascii');
  out.writeUInt16LE(TMPK_VER, 4);
  out.writeUInt16LE(0, 6);
  out.writeUInt32LE(count, 8);
  out.writeUInt32LE(dataOffset, 12);
  let p = TMPK_HEADER_SIZE;
  const hashBuf = Buffer.alloc(4);
  for (const enc of encoded) {
    const e = enc.entry;
    out.writeUInt32LE(enc.pathOffset, p); p += 4;
    out.writeUInt32LE(enc.pathLen, p); p += 4;
    out.writeUInt32LE(enc.offset, p); p += 4;
    out.writeUInt32LE(enc.stored.length, p); p += 4;
    out.writeUInt32LE(e.type, p); p += 4;
    out.writeUInt32LE(e.width || 0, p); p += 4;
    out.writeUInt32LE(e.height || 0, p); p += 4;
    out.writeUInt32LE(e.aux || 0, p); p += 4;
    out.writeUInt32LE(enc.originalSize, p); p += 4;
    hashBuf.writeUInt32LE(fnv1a(enc.originalData || e.data), 0);
    hashBuf.copy(out, p); p += 4;
    out.writeUInt32LE(enc.flags, p); p += 4;
    out.writeUInt32LE(0, p); p += 4;
  }
  for (let i = 0; i < count; i++) pathBuffers[i].copy(out, pathOffsets[i]);
  for (const enc of encoded) enc.stored.copy(out, enc.offset);
  return out;
}

function packGame(options = {}) {
  const projectDir = path.resolve(options.projectDir || '.');
  const tslbBuffer = options.tslbBuffer;
  if (!tslbBuffer) throw new Error('packGame requires tslbBuffer');
  const entries = [];
  entries.push({ path: 'game.tslb', type: TYPE.TSLB, data: Buffer.from(tslbBuffer), compressed: false });
  const cfg = options.config || {};
  const cfgLines = [];
  if (cfg.title) cfgLines.push('title=' + String(cfg.title).replace(/[\r\n]/g, ' '));
  if (cfg.width) cfgLines.push('width=' + Math.max(1, Math.floor(cfg.width)));
  if (cfg.height) cfgLines.push('height=' + Math.max(1, Math.floor(cfg.height)));
  if (cfg.orientation) cfgLines.push('orientation=' + String(cfg.orientation).replace(/[\r\n]/g, ' '));
  if (cfg.appId) cfgLines.push('appId=' + String(cfg.appId).replace(/[\r\n]/g, ' '));
  if (cfg.icon) cfgLines.push('icon=' + String(cfg.icon).replace(/[\r\n]/g, ' '));
  if (cfgLines.length) {
    entries.push({
      path: 'runtime.cfg', type: TYPE.CFG,
      data: Buffer.from(cfgLines.join('\n') + '\n', 'utf8'), compressed: false,
    });
  }

  const fontDir = options.fontDir;
  if (fontDir) {
    const fontPngPath = path.join(fontDir, 'kanit.png');
    const fontJsPath = path.join(fontDir, 'kanit.js');
    if (!fs.existsSync(fontPngPath) || !fs.existsSync(fontJsPath)) {
      throw new Error('_font is missing; run from the TMG repository: python3 tools/bake_font.py');
    }
    const atlas = decodePng(fs.readFileSync(fontPngPath));
    entries.push({
      path: '_font/kanit.png', type: TYPE.PNG, width: atlas.width, height: atlas.height,
      data: atlas.data, compressed: true,
    });
    const table = parseFontJs(fs.readFileSync(fontJsPath, 'utf8'));
    const fontBin = encodeFontTable(table);
    entries.push({ path: '_font/kanit.bin', type: TYPE.FONT, data: fontBin, compressed: true });
  }

  const exclude = loadExclude(projectDir);
  for (const file of collectAssetFiles(projectDir, exclude)) {
    const raw = fs.readFileSync(file.full);
    const ext = path.extname(file.rel).toLowerCase();
    if (ext === '.png') {
      const decoded = decodePng(raw);
      entries.push({
        path: file.rel, type: TYPE.PNG, width: decoded.width, height: decoded.height,
        data: decoded.data, compressed: true,
      });
    } else if (ext === '.wav') {
      const wav = parseWav(raw);
      const adpcm = encodeAdpcm(wav);
      entries.push({
        path: file.rel, type: TYPE.WAV, width: adpcm.sampleRate, height: adpcm.channels,
        aux: adpcm.frames, data: adpcm.data, compressed: true,
      });
    }
  }
  return packEntries(entries);
}

function readTmpk(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  if (buffer.length < TMPK_HEADER_SIZE || buffer.toString('ascii', 0, 4) !== TMPK_MAGIC) throw new Error('Invalid TMPK magic');
  const ver = buffer.readUInt16LE(4);
  if (ver !== TMPK_VER) throw new Error(`Unsupported TMPK version ${ver}`);
  const count = buffer.readUInt32LE(8);
  const totalSize = buffer.readUInt32LE(12);
  if (totalSize > buffer.length) throw new Error('Truncated TMPK file');
  const entries = [];
  let p = TMPK_HEADER_SIZE;
  for (let i = 0; i < count; i++) {
    if (p + TMPK_ENTRY_SIZE > buffer.length) throw new Error('Truncated TMPK entry table');
    const pathOff = buffer.readUInt32LE(p);
    const pathLen = buffer.readUInt32LE(p + 4);
    const offset = buffer.readUInt32LE(p + 8);
    const size = buffer.readUInt32LE(p + 12);
    const type = buffer.readUInt32LE(p + 16);
    const width = buffer.readUInt32LE(p + 20);
    const height = buffer.readUInt32LE(p + 24);
    const aux = buffer.readUInt32LE(p + 28);
    const originalSize = buffer.readUInt32LE(p + 32);
    const hash = buffer.readUInt32LE(p + 36);
    const flags = buffer.readUInt32LE(p + 40);
    p += TMPK_ENTRY_SIZE;
    if (pathOff + pathLen > buffer.length || offset + size > buffer.length) throw new Error('TMPK entry out of bounds');
    const stored = buffer.subarray(offset, offset + size);
    const data = (flags & FLAG_LZ) ? decompressLz(stored, originalSize) : Buffer.from(stored);
    entries.push({
      path: buffer.toString('utf8', pathOff, pathOff + pathLen),
      type, width, height, aux, originalSize, hash, flags, data,
    });
  }
  return { version: ver, totalSize, entries };
}

module.exports = {
  TMPK_MAGIC, TMPK_VER, TYPE, FLAG_LZ,
  encodeFontTable, decodeFontTable, parseFontJs,
  packGame, packEntries, readTmpk, collectAssetFiles, decodePng, parseWav, encodeAdpcm, decodeAdpcm,
};
