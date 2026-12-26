// Owner: Time And Time Studio
// Add a PE .rsrc section (RT_VERSION + optional RT_GROUP_ICON/RT_ICON) to a
// Windows template executable without external tools.
'use strict';

const path = require('node:path');
const { decodePng } = require('./png');

function align(value, alignment) { return Math.ceil(value / alignment) * alignment; }
function utf16z(text) { return Buffer.from(String(text) + '\0', 'utf16le'); }

function makeVersionInfo(config) {
  const parts = String(config.versionName || '1.0.0').split('.').map(n => Number(n) || 0);
  const major = parts[0] || 1, minor = parts[1] || 0, patch = parts[2] || 0, build = parts[3] || 0;
  const fixed = Buffer.alloc(52);
  fixed.writeUInt32LE(0xFEEF04BD, 0);
  fixed.writeUInt32LE(0x00010000, 4);
  fixed.writeUInt32LE(((major & 0xffff) << 16) | (minor & 0xffff), 8);
  fixed.writeUInt32LE(((patch & 0xffff) << 16) | (build & 0xffff), 12);
  fixed.writeUInt32LE(((major & 0xffff) << 16) | (minor & 0xffff), 16);
  fixed.writeUInt32LE(((patch & 0xffff) << 16) | (build & 0xffff), 20);
  fixed.writeUInt32LE(0x3f, 24);
  fixed.writeUInt32LE(0, 28);
  fixed.writeUInt32LE(0x40004, 32);
  fixed.writeUInt32LE(1, 36);
  fixed.writeUInt32LE(0, 40);
  fixed.writeUInt32LE(0, 44);
  fixed.writeUInt32LE(0, 48);

  function node(key, value, type, children = [], valueLengthOverride = null) {
    const keyBuf = utf16z(key);
    const head = Buffer.alloc(6);
    const wValueLength = valueLengthOverride !== null ? valueLengthOverride : (type === 1 ? (value ? Buffer.byteLength(value, 'utf16le') + 2 : 0) : value.length);
    head.writeUInt16LE(wValueLength, 2);
    head.writeUInt16LE(type, 4);
    const headerPlusKey = Buffer.concat([head, keyBuf]);
    const padLen = (4 - (headerPlusKey.length % 4)) % 4;
    const valueBuf = typeof value === 'string' ? (type === 1 ? Buffer.concat([utf16z(value)]) : Buffer.alloc(0)) : value;
    const paddedHeader = Buffer.concat([headerPlusKey, Buffer.alloc(padLen)]);
    const bodyParts = [paddedHeader];
    if (valueBuf && valueBuf.length) bodyParts.push(valueBuf);
    let bodyLen = bodyParts.reduce((s, b) => s + b.length, 0);
    const childOffsets = [];
    let childBuf = Buffer.alloc(0);
    for (const child of children) {
      const childPad = (4 - ((paddedHeader.length + (valueBuf ? valueBuf.length : 0) + childBuf.length) % 4)) % 4;
      childBuf = Buffer.concat([childBuf, Buffer.alloc(childPad), child]);
    }
    if (children.length) {
      const valueEnd = paddedHeader.length + (valueBuf ? valueBuf.length : 0);
      const padToChild = (4 - (valueEnd % 4)) % 4;
      bodyLen = valueEnd + padToChild;
      const out = Buffer.concat([paddedHeader, valueBuf || Buffer.alloc(0), Buffer.alloc(padToChild), childBuf]);
      out.writeUInt16LE(out.length, 0);
      return out;
    }
    bodyLen = paddedHeader.length + (valueBuf ? valueBuf.length : 0);
    const out = Buffer.concat([paddedHeader, valueBuf || Buffer.alloc(0)]);
    out.writeUInt16LE(out.length, 0);
    void bodyLen; void childOffsets;
    return out;
  }

  const stringValues = {
    CompanyName: config.companyName || 'Time And Time Studio',
    FileDescription: config.title || 'TMR Game',
    FileVersion: config.versionName || '1.0.0',
    InternalName: config.internalName || 'tmr',
    OriginalFilename: config.originalFilename || path.basename(config.fileName || 'game.exe'),
    ProductName: config.title || 'TMR Game',
    ProductVersion: config.versionName || '1.0.0',
  };
  const strings = Object.entries(stringValues).map(([k, v]) => node(k, String(v), 1));
  const table = node('040904b0', Buffer.alloc(0), 1, strings, 0);
  const stringFileInfo = node('StringFileInfo', Buffer.alloc(0), 1, [table], 0);
  const translation = Buffer.alloc(4); translation.writeUInt32LE(0x040904b0, 0);
  const varNode = node('Translation', translation, 0, [], 4);
  const varFileInfo = node('VarFileInfo', Buffer.alloc(0), 1, [varNode], 0);
  const root = node('VS_VERSION_INFO', fixed, 0, [stringFileInfo, varFileInfo], fixed.length);
  return root;
}

function makeIconResources(pngBuffer) {
  const decoded = decodePng(pngBuffer);
  let { width, height } = decoded;
  let rgba = decoded.data;
  const maxSide = 256;
  if (width > maxSide || height > maxSide) {
    const scale = Math.min(maxSide / width, maxSide / height);
    const nw = Math.max(1, Math.round(width * scale)), nh = Math.max(1, Math.round(height * scale));
    const resized = Buffer.alloc(nw * nh * 4);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      const sx = Math.min(width - 1, Math.floor(x / scale)), sy = Math.min(height - 1, Math.floor(y / scale));
      rgba.copy(resized, (y * nw + x) * 4, (sy * width + sx) * 4, (sy * width + sx) * 4 + 4);
    }
    width = nw; height = nh; rgba = resized;
  }
  // 32-bit BGRA DIB icon image (BITMAPINFOHEADER + XOR bitmap + AND mask).
  const pixelBytes = width * height * 4;
  const maskRow = align(width, 32) / 8;
  const maskBytes = maskRow * height;
  const dib = Buffer.alloc(40 + pixelBytes + maskBytes);
  dib.writeUInt32LE(40, 0);
  dib.writeInt32LE(width, 4);
  dib.writeInt32LE(height * 2, 8);
  dib.writeUInt16LE(1, 12);
  dib.writeUInt16LE(32, 14);
  dib.writeUInt32LE(0, 16);
  dib.writeUInt32LE(pixelBytes + maskBytes, 20);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const src = ((height - 1 - y) * width + x) * 4;
      const dst = 40 + (y * width + x) * 4;
      dib[dst] = rgba[src + 2];
      dib[dst + 1] = rgba[src + 1];
      dib[dst + 2] = rgba[src];
      dib[dst + 3] = rgba[src + 3];
    }
  }
  const group = Buffer.alloc(6 + 14);
  group.writeUInt16LE(0, 0); group.writeUInt16LE(1, 2); group.writeUInt16LE(1, 4);
  group.writeUInt8(width >= 256 ? 0 : width, 6);
  group.writeUInt8(height >= 256 ? 0 : height, 7);
  group.writeUInt8(0, 8); group.writeUInt8(0, 9);
  group.writeUInt16LE(1, 10); group.writeUInt16LE(32, 12);
  group.writeUInt32LE(dib.length, 14);
  group.writeUInt16LE(1, 18);
  return { icon: dib, group };
}

function buildResourceSection(resources, baseRva = 0) {
  // resources: [{ typeId, id, langId, data }]
  // Build tree: root -> types -> ids -> langs -> data entries.
  const types = new Map();
  for (const res of resources) {
    if (!types.has(res.typeId)) types.set(res.typeId, new Map());
    const ids = types.get(res.typeId);
    if (!ids.has(res.id)) ids.set(res.id, []);
    ids.get(res.id).push(res);
  }
  const dirs = [];
  function layoutDirectory(node) {
    // node: { entries: sorted [{id, child}] }, children already laid out? We'll
    // allocate placeholder directories first, then data entries, then blobs.
    const dirIndex = dirs.length;
    dirs.push({ node, offset: 0 });
    return dirIndex;
  }
  const rootNode = { entries: [] };
  const nodeByMap = new Map();
  for (const [typeId, ids] of types) {
    const typeNode = { entries: [] };
    rootNode.entries.push({ id: typeId, node: typeNode });
    for (const [id, langs] of ids) {
      const idNode = { entries: [] };
      typeNode.entries.push({ id, node: idNode });
      for (const res of langs) {
        idNode.entries.push({ id: res.langId, data: res.data });
      }
    }
  }
  function sortEntries(node) {
    if (!node.entries) return;
    node.entries.sort((a, b) => a.id - b.id);
    for (const e of node.entries) if (e.node) sortEntries(e.node);
  }
  sortEntries(rootNode);

  // Assign directory offsets sequentially.
  let cursor = 0;
  const offsetMap = new Map();
  function assign(node) {
    offsetMap.set(node, cursor);
    cursor += 16 + node.entries.length * 8;
    for (const e of node.entries) if (e.node) assign(e.node);
  }
  assign(rootNode);
  // Data entries after directories (aligned 4).
  cursor = align(cursor, 4);
  const dataEntryOffsets = new Map();
  function assignData(node) {
    for (const e of node.entries) {
      if (e.node) assignData(e.node);
      else {
        dataEntryOffsets.set(e, cursor);
        cursor += 16;
      }
    }
  }
  assignData(rootNode);
  // Blobs after data entries (aligned 4).
  cursor = align(cursor, 4);
  const blobOffsets = new Map();
  function assignBlobs(node) {
    for (const e of node.entries) {
      if (e.node) assignBlobs(e.node);
      else {
        blobOffsets.set(e, cursor);
        cursor += e.data.length;
        cursor = align(cursor, 4);
      }
    }
  }
  assignBlobs(rootNode);
  const out = Buffer.alloc(cursor);
  function writeDir(node) {
    const off = offsetMap.get(node);
    out.writeUInt16LE(0, off + 12);
    out.writeUInt16LE(node.entries.length, off + 14);
    node.entries.forEach((e, idx) => {
      const eo = off + 16 + idx * 8;
      out.writeUInt32LE(e.id >>> 0, eo);
      if (e.node) {
        out.writeUInt32LE((0x80000000 | offsetMap.get(e.node)) >>> 0, eo + 4);
        writeDir(e.node);
      } else {
        out.writeUInt32LE(dataEntryOffsets.get(e), eo + 4);
      }
    });
  }
  writeDir(rootNode);
  for (const [e, off] of dataEntryOffsets) {
    out.writeUInt32LE(baseRva + blobOffsets.get(e), off);
    out.writeUInt32LE(e.data.length, off + 4);
    out.writeUInt32LE(0, off + 8);
    out.writeUInt32LE(0, off + 12);
    e.data.copy(out, blobOffsets.get(e));
  }
  return out;
}

function addResources(peBuffer, config = {}) {
  const buf = Buffer.from(peBuffer);
  if (buf.length < 0x100 || buf.toString('ascii', 0, 2) !== 'MZ') throw new Error('Invalid PE executable');
  const peOff = buf.readUInt32LE(0x3c);
  if (buf.toString('ascii', peOff, peOff + 4) !== 'PE\0\0') throw new Error('Invalid PE signature');
  const coff = peOff + 4;
  const sectionCount = buf.readUInt16LE(coff + 2);
  const sizeOfOptionalHeader = buf.readUInt16LE(coff + 16);
  const optional = peOff + 24;
  const magic = buf.readUInt16LE(optional);
  if (magic !== 0x20b && magic !== 0x10b) throw new Error('Unsupported PE optional header');
  const is64 = magic === 0x20b;
  const sizeOfImageOff = optional + 56;
  const sectionAlignment = buf.readUInt32LE(optional + 32);
  const fileAlignment = buf.readUInt32LE(optional + 36);
  const dataDirOff = optional + (is64 ? 112 : 96);
  const sectionsOff = optional + sizeOfOptionalHeader;
  if (sectionsOff + sectionCount * 40 + 40 > buf.readUInt32LE(optional + 60)) throw new Error('PE header has no room for another section');

  let maxVirtualEnd = 0, maxRawEnd = 0;
  for (let i = 0; i < sectionCount; i++) {
    const s = sectionsOff + i * 40;
    const vsize = buf.readUInt32LE(s + 8);
    const va = buf.readUInt32LE(s + 12);
    const rawSize = buf.readUInt32LE(s + 16);
    const rawPtr = buf.readUInt32LE(s + 20);
    maxVirtualEnd = Math.max(maxVirtualEnd, align(va + Math.max(vsize, rawSize || vsize), sectionAlignment));
    maxRawEnd = Math.max(maxRawEnd, rawPtr + rawSize);
  }
  const resources = [];
  const versionData = makeVersionInfo(config);
  resources.push({ typeId: 16, id: 1, langId: 0x0409, data: versionData });
  if (config.iconPng) {
    const icon = makeIconResources(config.iconPng);
    resources.push({ typeId: 3, id: 1, langId: 0x0409, data: icon.icon });
    resources.push({ typeId: 14, id: 1, langId: 0x0409, data: icon.group });
  }
  const rsrc = buildResourceSection(resources, maxVirtualEnd);
  const rawPtr = align(Math.max(buf.length, maxRawEnd), fileAlignment);
  const rawSize = align(rsrc.length, fileAlignment);
  const newFile = Buffer.alloc(rawPtr + rawSize);
  buf.copy(newFile, 0);
  rsrc.copy(newFile, rawPtr);
  // New section header.
  const sh = sectionsOff + sectionCount * 40;
  newFile.write('.rsrc\0\0\0', sh, 'ascii');
  newFile.writeUInt32LE(rsrc.length, sh + 8);
  newFile.writeUInt32LE(maxVirtualEnd, sh + 12);
  newFile.writeUInt32LE(rawSize, sh + 16);
  newFile.writeUInt32LE(rawPtr, sh + 20);
  newFile.writeUInt32LE(0x40000040, sh + 36);
  newFile.writeUInt16LE(sectionCount + 1, coff + 2);
  newFile.writeUInt32LE(align(maxVirtualEnd + rsrc.length, sectionAlignment), sizeOfImageOff);
  // Data directory 2 = resource table.
  newFile.writeUInt32LE(maxVirtualEnd, dataDirOff + 2 * 8);
  newFile.writeUInt32LE(rsrc.length, dataDirOff + 2 * 8 + 4);
  // Recompute optional header checksum is optional; clear it.
  newFile.writeUInt32LE(0, optional + 64);
  return newFile;
}

module.exports = { addResources, buildResourceSection, makeVersionInfo };
