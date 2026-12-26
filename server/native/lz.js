// Owner: Time And Time Studio
// Simple LZ4-block-style compressor/decompressor used by the native asset pack.
'use strict';

function compressLz(input) {
  const src = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const n = src.length;
  const out = [];
  const hash = new Map();
  let anchor = 0;
  let ip = 0;
  const limit = n - 4;

  function emitLen(len) {
    while (len >= 255) { out.push(255); len -= 255; }
    out.push(len);
  }
  function emitSequence(litStart, litLen, offset, matchLen) {
    const tokenPos = out.length;
    out.push(0);
    const litNib = Math.min(15, litLen);
    const matchNib = matchLen > 0 ? Math.min(15, matchLen - 4) : 0;
    out[tokenPos] = (litNib << 4) | matchNib;
    if (litLen >= 15) emitLen(litLen - 15);
    for (let i = 0; i < litLen; i++) out.push(src[litStart + i]);
    if (matchLen > 0) {
      out.push(offset & 0xff, (offset >> 8) & 0xff);
      if (matchLen - 4 >= 15) emitLen(matchLen - 4 - 15);
    }
  }

  while (ip < limit) {
    const key = (src[ip] << 16) | (src[ip + 1] << 8) | src[ip + 2];
    const prev = hash.get(key);
    hash.set(key, ip);
    if (prev !== undefined && ip - prev <= 65535 && ip - prev > 0 &&
        src[prev] === src[ip] && src[prev + 1] === src[ip + 1] && src[prev + 2] === src[ip + 2]) {
      let matchLen = 3;
      while (ip + matchLen < n && matchLen < 0x7fffffff &&
             src[prev + matchLen] === src[ip + matchLen]) matchLen++;
      // LZ4 match length nibble encodes length-4; require at least 4 bytes.
      if (matchLen >= 4) {
        emitSequence(anchor, ip - anchor, ip - prev, matchLen);
        // Insert skipped positions into the hash table.
        for (let k = 1; k < matchLen && ip + k < limit; k++) {
          const p = ip + k;
          hash.set((src[p] << 16) | (src[p + 1] << 8) | src[p + 2], p);
        }
        ip += matchLen;
        anchor = ip;
        continue;
      }
    }
    ip++;
  }
  emitSequence(anchor, n - anchor, 0, 0);
  return Buffer.from(out);
}

function decompressLz(input, expectedSize) {
  const src = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const out = expectedSize !== undefined && expectedSize !== null
    ? Buffer.alloc(expectedSize)
    : Buffer.alloc(Math.max(0, src.length * 4));
  let ip = 0, op = 0;
  const ensure = (need) => {
    if (op + need <= out.length) return;
    if (expectedSize !== undefined && expectedSize !== null) throw new Error('LZ output overflow');
    const grown = Buffer.alloc(Math.max(out.length * 2, op + need));
    out.copy(grown, 0, 0, op);
    out = grown;
  };
  while (ip < src.length) {
    const token = src[ip++];
    let litLen = token >> 4;
    if (litLen === 15) {
      let b;
      do { if (ip >= src.length) throw new Error('Truncated LZ literal length'); b = src[ip++]; litLen += b; } while (b === 255);
    }
    if (ip + litLen > src.length) throw new Error('Truncated LZ literals');
    ensure(litLen);
    src.copy(out, op, ip, ip + litLen);
    ip += litLen; op += litLen;
    if (ip >= src.length) break;
    if (ip + 2 > src.length) throw new Error('Truncated LZ offset');
    const offset = src[ip] | (src[ip + 1] << 8); ip += 2;
    if (offset === 0 || offset > op) throw new Error('Invalid LZ back-reference offset');
    let matchLen = (token & 0x0f) + 4;
    if ((token & 0x0f) === 15) {
      let b;
      do { if (ip >= src.length) throw new Error('Truncated LZ match length'); b = src[ip++]; matchLen += b; } while (b === 255);
    }
    ensure(matchLen);
    for (let i = 0; i < matchLen; i++) out[op + i] = out[op - offset + i];
    op += matchLen;
  }
  if (expectedSize !== undefined && expectedSize !== null && op !== expectedSize) {
    throw new Error(`LZ size mismatch (${op} != ${expectedSize})`);
  }
  return expectedSize !== undefined && expectedSize !== null ? out : out.subarray(0, op);
}

module.exports = { compressLz, decompressLz };
