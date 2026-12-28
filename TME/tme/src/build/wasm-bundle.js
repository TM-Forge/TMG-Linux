// Owner: Time And Time Studio
// Builds a self-contained game.wasm: the TEMF WebAssembly runtime template
// with the compiled TSLB code and baked Kanit font table attached as custom
// sections. Browsers ignore custom sections when compiling/instantiating, and
// the runtime host reads them back with WebAssembly.Module.customSections().
'use strict';

const fs = require('fs');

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
  const glyphBytes = glyphs.length * 16;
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
  const headerSize = 4 + 4 * 7;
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

function encodeUleb(value) {
  let v = Number(value) >>> 0;
  const bytes = [];
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v !== 0) byte |= 0x80;
    bytes.push(byte);
  } while (v !== 0);
  return Buffer.from(bytes);
}

function appendCustomSection(wasm, name, data) {
  const nameBytes = Buffer.from(name, 'utf8');
  const payload = Buffer.concat([encodeUleb(nameBytes.length), nameBytes, Buffer.from(data)]);
  return Buffer.concat([wasm, Buffer.from([0]), encodeUleb(payload.length), payload]);
}

function buildGameWasm({ templateBuffer, tslbBuffer, fontJsText }) {
  if (!Buffer.isBuffer(tslbBuffer) || tslbBuffer.length < 16 || tslbBuffer.toString('ascii', 0, 4) !== 'TSLB') {
    throw new Error('Compiled TSLB bytecode is missing or invalid');
  }
  const fontTable = encodeFontTable(parseFontJs(fontJsText));
  let out = Buffer.from(templateBuffer);
  out = appendCustomSection(out, 'tslb', tslbBuffer);
  out = appendCustomSection(out, 'font', fontTable);
  return out;
}

module.exports = { parseFontJs, encodeFontTable, appendCustomSection, buildGameWasm };
