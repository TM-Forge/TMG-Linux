// Owner: Time And Time Studio
// Android binary XML (AXML) manifest patcher for APK export.
'use strict';

const ANDROID_NS = 'http://schemas.android.com/apk/res/android';
const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_TYPE = 0x0003;
const RES_XML_RESOURCE_MAP_TYPE = 0x0180;
const RES_XML_START_ELEMENT_TYPE = 0x0102;
const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const NO_INDEX = 0xffffffff;

function decodeLength8(buf, p) {
  let len = buf[p++];
  if (len & 0x80) len = ((len & 0x7f) << 8) | buf[p++];
  return { len, next: p };
}

function decodeUtf8PoolString(buf, dataStart, strStart) {
  let p = dataStart + strStart;
  const u16 = decodeLength8(buf, p);
  p = u16.next;
  const u8 = decodeLength8(buf, p);
  p = u8.next;
  const str = buf.toString('utf8', p, p + u8.len);
  return { str, next: p + u8.len + 1, utf16len: u16.len };
}

function decodeUtf16PoolString(buf, dataStart, strStart) {
  let p = dataStart + strStart;
  let len = buf.readUInt16LE(p); p += 2;
  if (len & 0x8000) {
    len = ((len & 0x7fff) << 16) | buf.readUInt16LE(p);
    p += 2;
  }
  const str = buf.toString('utf16le', p, p + len * 2);
  return { str, next: p + len * 2 + 2, utf16len: len };
}

function parseStringPool(chunk, chunkStart) {
  const buf = chunk.buffer;
  const headerSize = chunk.headerSize;
  const stringCount = buf.readUInt32LE(chunkStart + 8);
  const styleCount = buf.readUInt32LE(chunkStart + 12);
  const flags = buf.readUInt32LE(chunkStart + 16);
  const stringsStart = buf.readUInt32LE(chunkStart + 20);
  const isUtf8 = (flags & 0x100) !== 0;
  const strings = [];
  for (let i = 0; i < stringCount; i++) {
    const offset = buf.readUInt32LE(chunkStart + headerSize + i * 4);
    const s = isUtf8
      ? decodeUtf8PoolString(buf, chunkStart + stringsStart, offset)
      : decodeUtf16PoolString(buf, chunkStart + stringsStart, offset);
    strings.push(s.str);
  }
  return { strings, styleCount, isUtf8 };
}

function encodeUtf8Length(value) {
  if (value < 0x80) return Buffer.from([value]);
  return Buffer.from([0x80 | ((value >> 8) & 0x7f), value & 0xff]);
}

function buildStringPool(strings) {
  const count = strings.length;
  const headerSize = 28;
  const stringsStart = headerSize + count * 4;
  const parts = [];
  const offsets = [];
  let cursor = 0;
  for (const str of strings) {
    offsets.push(cursor);
    let utf16len = 0;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      utf16len += (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) ? 2 : 1;
    }
    const bytes = Buffer.from(str, 'utf8');
    const u16Bytes = encodeUtf8Length(Math.min(utf16len, 0x7fff));
    const lenBytes = encodeUtf8Length(bytes.length);
    parts.push(u16Bytes, lenBytes, bytes, Buffer.from([0]));
    cursor += u16Bytes.length + lenBytes.length + bytes.length + 1;
  }
  let data = Buffer.concat(parts);
  if (data.length % 4 !== 0) data = Buffer.concat([data, Buffer.alloc(4 - (data.length % 4))]);
  const size = stringsStart + data.length;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(RES_STRING_POOL_TYPE, 0);
  header.writeUInt16LE(headerSize, 2);
  header.writeUInt32LE(size, 4);
  header.writeUInt32LE(count, 8);
  header.writeUInt32LE(0, 12); // styles
  header.writeUInt32LE(0x100, 16); // UTF-8
  header.writeUInt32LE(stringsStart, 20);
  header.writeUInt32LE(0, 24);
  const offBuf = Buffer.alloc(count * 4);
  for (let i = 0; i < count; i++) offBuf.writeUInt32LE(offsets[i], i * 4);
  return Buffer.concat([header, offBuf, data]);
}

function readChunks(buf) {
  if (buf.length < 8) throw new Error('AXML too small');
  const fileType = buf.readUInt16LE(0);
  if (fileType !== RES_XML_TYPE) throw new Error('Not an Android binary XML manifest');
  const headerSize = buf.readUInt16LE(2);
  const totalSize = buf.readUInt32LE(4);
  if (totalSize > buf.length) throw new Error('Truncated AXML file');
  const chunks = [];
  let p = headerSize;
  while (p < totalSize) {
    if (p + 8 > totalSize) throw new Error('Truncated AXML chunk header');
    const type = buf.readUInt16LE(p);
    const chHeaderSize = buf.readUInt16LE(p + 2);
    const size = buf.readUInt32LE(p + 4);
    if (size < 8 || p + size > totalSize) throw new Error('Invalid AXML chunk size');
    chunks.push({ type, headerSize: chHeaderSize, size, start: p, buffer: buf });
    p += size;
  }
  return chunks;
}

function chunkName(buf, index) { return index; }

function patchManifest(input, options = {}) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const chunks = readChunks(buf);
  const poolChunk = chunks.find(c => c.type === RES_STRING_POOL_TYPE);
  if (!poolChunk) throw new Error('AXML string pool missing');
  const pool = parseStringPool(poolChunk, poolChunk.start);
  const strings = pool.strings.slice();
  let addedStrings = 0;
  function intern(value) {
    const str = String(value);
    const idx = strings.indexOf(str);
    if (idx >= 0) return idx;
    strings.push(str);
    addedStrings++;
    return strings.length - 1;
  }
  const newPackage = options.packageName !== undefined ? intern(options.packageName) : null;
  const newLabel = options.label !== undefined ? intern(options.label) : null;
  const newVersionName = options.versionName !== undefined ? intern(String(options.versionName)) : null;
  const versionCode = options.versionCode !== undefined ? Number(options.versionCode) : null;
  const orientation = options.orientation === 'portrait' ? 1 : options.orientation === 'landscape' ? 0 : null;

  const outChunks = [];
  const attrName = (idx) => (idx < pool.strings.length ? pool.strings[idx] : strings[idx]);
  let sawPackage = false, sawVersionCode = false, sawVersionName = false, sawLabel = false;

  for (const chunk of chunks) {
    if (chunk.type === RES_STRING_POOL_TYPE) {
      outChunks.push({ type: 'stringpool' });
      continue;
    }
    if (chunk.type === RES_XML_RESOURCE_MAP_TYPE) {
      outChunks.push({ type: 'resourcemap', original: buf.subarray(chunk.start, chunk.start + chunk.size) });
      continue;
    }
    if (chunk.type === RES_XML_START_ELEMENT_TYPE) {
      const start = chunk.start;
      const nodeHeader = chunk.headerSize || 16;
      const extStart = start + nodeHeader;
      const nameIdx = buf.readUInt32LE(extStart + 4);
      const elemName = attrName(nameIdx);
      const attrStartField = buf.readUInt16LE(extStart + 8);
      const attrSize = buf.readUInt16LE(extStart + 10) || 20;
      const attrCount = buf.readUInt16LE(extStart + 12);
      const attrBase = start + nodeHeader + (attrStartField >= 20 ? attrStartField : 20);
      const chunkCopy = Buffer.from(buf.subarray(start, start + chunk.size));
      const relBase = attrBase - start;
      for (let i = 0; i < attrCount; i++) {
        const off = relBase + i * attrSize;
        if (off + 20 > chunkCopy.length) break;
        const nsIdx = chunkCopy.readUInt32LE(off);
        const aNameIdx = chunkCopy.readUInt32LE(off + 4);
        const aName = attrName(aNameIdx);
        const ns = nsIdx === NO_INDEX ? '' : attrName(nsIdx);
        const isAndroid = ns === ANDROID_NS;
        const bodyOff = relBase + i * attrSize; // local replace below
        const setString = (strIdx) => {
          chunkCopy.writeUInt32LE(strIdx, off + 8); // rawValue
          chunkCopy.writeUInt16LE(8, off + 12);
          chunkCopy.writeUInt8(0, off + 14);
          chunkCopy.writeUInt8(TYPE_STRING, off + 15);
          chunkCopy.writeUInt32LE(strIdx, off + 16);
        };
        const setInt = (value) => {
          chunkCopy.writeUInt32LE(NO_INDEX, off + 8);
          chunkCopy.writeUInt16LE(8, off + 12);
          chunkCopy.writeUInt8(0, off + 14);
          chunkCopy.writeUInt8(TYPE_INT_DEC, off + 15);
          chunkCopy.writeInt32LE(value, off + 16);
        };
        void bodyOff;
        if (elemName === 'manifest' && !isAndroid && aName === 'package' && newPackage !== null) {
          setString(newPackage); sawPackage = true;
        } else if (elemName === 'manifest' && isAndroid && aName === 'versionCode' && versionCode !== null) {
          setInt(versionCode); sawVersionCode = true;
        } else if (elemName === 'manifest' && isAndroid && aName === 'versionName' && newVersionName !== null) {
          setString(newVersionName); sawVersionName = true;
        } else if (aName === 'label' && isAndroid && newLabel !== null) {
          if (elemName === 'application' || elemName === 'activity') { setString(newLabel); sawLabel = true; }
        } else if (isAndroid && aName === 'screenOrientation' && orientation !== null && elemName === 'activity') {
          setInt(orientation);
        }
      }
      outChunks.push({ type: 'raw', data: chunkCopy });
      continue;
    }
    outChunks.push({ type: 'raw', data: Buffer.from(buf.subarray(chunk.start, chunk.start + chunk.size)) });
  }
  if (options.packageName !== undefined && !sawPackage) throw new Error('AXML manifest has no package attribute to patch');
  if (options.versionCode !== undefined && !sawVersionCode) throw new Error('AXML manifest has no versionCode attribute to patch');
  if (options.versionName !== undefined && !sawVersionName) throw new Error('AXML manifest has no versionName attribute to patch');
  if (options.label !== undefined && !sawLabel) throw new Error('AXML manifest has no application label attribute to patch');

  const newPool = buildStringPool(strings);
  const resourceMap = outChunks.find(c => c.type === 'resourcemap');
  let resourceMapChunk = null;
  if (resourceMap) {
    const orig = resourceMap.original;
    const origCount = (orig.length - 8) / 4;
    const newCount = Math.max(origCount, strings.length);
    const body = Buffer.alloc(newCount * 4);
    orig.copy(body, 0, 8);
    resourceMapChunk = Buffer.alloc(8 + body.length);
    resourceMapChunk.writeUInt16LE(RES_XML_RESOURCE_MAP_TYPE, 0);
    resourceMapChunk.writeUInt16LE(8, 2);
    resourceMapChunk.writeUInt32LE(resourceMapChunk.length, 4);
    body.copy(resourceMapChunk, 8);
  }
  const parts = [];
  for (const ch of outChunks) {
    if (ch.type === 'stringpool') parts.push(newPool);
    else if (ch.type === 'resourcemap') parts.push(resourceMapChunk);
    else parts.push(ch.data);
  }
  const body = Buffer.concat(parts);
  const header = Buffer.alloc(8);
  header.writeUInt16LE(RES_XML_TYPE, 0);
  header.writeUInt16LE(8, 2);
  header.writeUInt32LE(8 + body.length, 4);
  return Buffer.concat([header, body]);
}

// Exported for tests/diagnostics: read start elements and attributes.
function dumpManifest(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const chunks = readChunks(buf);
  const poolChunk = chunks.find(c => c.type === RES_STRING_POOL_TYPE);
  const pool = parseStringPool(poolChunk, poolChunk.start);
  const elements = [];
  for (const chunk of chunks) {
    if (chunk.type !== RES_XML_START_ELEMENT_TYPE) continue;
    const start = chunk.start;
    const nodeHeader = chunk.headerSize || 16;
    const extStart = start + nodeHeader;
    const nameIdx = buf.readUInt32LE(extStart + 4);
    const attrStartField = buf.readUInt16LE(extStart + 8);
    const attrSize = buf.readUInt16LE(extStart + 10) || 20;
    const attrCount = buf.readUInt16LE(extStart + 12);
    const attrBase = start + nodeHeader + (attrStartField >= 20 ? attrStartField : 20);
    const attrs = [];
    for (let i = 0; i < attrCount; i++) {
      const off = attrBase + i * attrSize;
      const nsIdx = buf.readUInt32LE(off);
      const aNameIdx = buf.readUInt32LE(off + 4);
      const rawValue = buf.readUInt32LE(off + 8);
      const dataType = buf.readUInt8(off + 15);
      const data = buf.readUInt32LE(off + 16);
      attrs.push({
        ns: nsIdx === NO_INDEX ? '' : pool.strings[nsIdx],
        name: pool.strings[aNameIdx],
        raw: rawValue === NO_INDEX ? null : (rawValue < pool.strings.length ? pool.strings[rawValue] : null),
        type: dataType,
        data: dataType === TYPE_STRING ? (data < pool.strings.length ? pool.strings[data] : null) : data,
      });
    }
    elements.push({ name: pool.strings[nameIdx], attrs });
  }
  return { strings: pool.strings, elements };
}

module.exports = { patchManifest, dumpManifest, parseStringPool, buildStringPool, ANDROID_NS };
