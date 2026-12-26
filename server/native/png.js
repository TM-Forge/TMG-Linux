// Owner: Time And Time Studio
// Minimal PNG decoder in pure Node (node:zlib) used by the native packer.
'use strict';

const zlib = require('node:zlib');

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(sig)) throw new Error('Invalid PNG signature');
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  let palette = null, trns = null;
  const idat = [];
  let sawIhdr = false, sawIend = false;
  while (pos + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(pos);
    const type = buffer.toString('ascii', pos + 4, pos + 8);
    const dataStart = pos + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) throw new Error(`Truncated PNG chunk ${type}`);
    const data = buffer.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      if (length < 13) throw new Error('Invalid IHDR');
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[10] !== 0 || data[11] !== 0) throw new Error('Unsupported PNG compression/filter method');
      interlace = data[12];
      sawIhdr = true;
    } else if (type === 'PLTE') {
      palette = Buffer.from(data);
    } else if (type === 'tRNS') {
      trns = Buffer.from(data);
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      sawIend = true;
      break;
    }
    pos = dataEnd + 4;
  }
  if (!sawIhdr) throw new Error('PNG missing IHDR');
  if (!sawIend) throw new Error('PNG missing IEND');
  if (width <= 0 || height <= 0) throw new Error('PNG has invalid dimensions');
  if (width * height > 64 * 1024 * 1024) throw new Error('PNG is too large');
  if (interlace !== 0 && interlace !== 1) throw new Error('Unsupported PNG interlace method');

  const channelsByType = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = channelsByType[colorType];
  if (!channels) throw new Error(`Unsupported PNG color type ${colorType}`);
  const validDepths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
  if (!validDepths[colorType].includes(bitDepth)) throw new Error(`Unsupported PNG bit depth ${bitDepth} for color type ${colorType}`);
  if (colorType === 3 && (!palette || palette.length % 3 !== 0)) throw new Error('Indexed PNG missing valid PLTE');

  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat)); }
  catch (err) { throw new Error('PNG IDAT inflate failed: ' + err.message); }
  const bitsPerPixel = channels * bitDepth;
  const filterRowBytes = (w) => Math.ceil((w * bitsPerPixel) / 8);

  // Adam7 passes: xStart, yStart, xStep, yStep
  const passes = interlace === 0
    ? [{ x0: 0, y0: 0, dx: 1, dy: 1, w: width, h: height }]
    : [
        { x0: 0, y0: 0, dx: 8, dy: 8 },
        { x0: 4, y0: 0, dx: 8, dy: 8 },
        { x0: 0, y0: 4, dx: 4, dy: 8 },
        { x0: 2, y0: 0, dx: 4, dy: 4 },
        { x0: 0, y0: 2, dx: 2, dy: 4 },
        { x0: 1, y0: 0, dx: 2, dy: 2 },
        { x0: 0, y0: 1, dx: 1, dy: 2 },
      ].map(p => ({ ...p, w: p.x0 < width ? Math.ceil((width - p.x0) / p.dx) : 0, h: p.y0 < height ? Math.ceil((height - p.y0) / p.dy) : 0 }));

  const rgba = Buffer.alloc(width * height * 4);
  let offset = 0;
  const maxSample = (1 << bitDepth) - 1;

  function readSample(row, sampleIndex) {
    if (bitDepth === 8) return row[sampleIndex];
    if (bitDepth === 16) return (row[sampleIndex * 2] << 8) | row[sampleIndex * 2 + 1];
    const bitPos = sampleIndex * bitDepth;
    const byte = row[bitPos >> 3];
    const shift = 8 - bitDepth - (bitPos & 7);
    return (byte >> shift) & maxSample;
  }

  for (const pass of passes) {
    if (pass.w === 0 || pass.h === 0) continue;
    const rowBytes = filterRowBytes(pass.w);
    const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
    let prev = Buffer.alloc(rowBytes);
    for (let y = 0; y < pass.h; y++) {
      if (offset + rowBytes + 1 > raw.length) throw new Error('PNG image data is truncated');
      const filter = raw[offset++];
      const row = Buffer.from(raw.subarray(offset, offset + rowBytes));
      offset += rowBytes;
      for (let i = 0; i < rowBytes; i++) {
        const a = i >= bpp ? row[i - bpp] : 0;
        const b = prev[i];
        const c = i >= bpp ? prev[i - bpp] : 0;
        switch (filter) {
          case 0: break;
          case 1: row[i] = (row[i] + a) & 0xff; break;
          case 2: row[i] = (row[i] + b) & 0xff; break;
          case 3: row[i] = (row[i] + ((a + b) >> 1)) & 0xff; break;
          case 4: row[i] = (row[i] + paeth(a, b, c)) & 0xff; break;
          default: throw new Error(`Invalid PNG filter ${filter}`);
        }
      }
      for (let x = 0; x < pass.w; x++) {
        const dx = pass.x0 + x * pass.dx;
        const dy = pass.y0 + y * pass.dy;
        if (dx >= width || dy >= height) continue;
        const out = (dy * width + dx) * 4;
        let r = 0, g = 0, b = 0, a = 255;
        if (colorType === 0) {
          const v = readSample(row, x);
          const gray = bitDepth === 16 ? v >> 8 : bitDepth === 8 ? v : Math.round((v * 255) / maxSample);
          r = g = b = gray;
          if (trns && trns.length >= 2 && v === trns.readUInt16BE(0)) a = 0;
        } else if (colorType === 2) {
          const rv = readSample(row, x * 3), gv = readSample(row, x * 3 + 1), bv = readSample(row, x * 3 + 2);
          r = bitDepth === 16 ? rv >> 8 : rv; g = bitDepth === 16 ? gv >> 8 : gv; b = bitDepth === 16 ? bv >> 8 : bv;
          if (trns && trns.length >= 6 && rv === trns.readUInt16BE(0) && gv === trns.readUInt16BE(2) && bv === trns.readUInt16BE(4)) a = 0;
        } else if (colorType === 3) {
          const idx = readSample(row, x);
          if (idx * 3 + 2 >= palette.length) throw new Error('PNG palette index out of range');
          r = palette[idx * 3]; g = palette[idx * 3 + 1]; b = palette[idx * 3 + 2];
          if (trns && idx < trns.length) a = trns[idx];
        } else if (colorType === 4) {
          const v = readSample(row, x * 2);
          const av = readSample(row, x * 2 + 1);
          r = g = b = bitDepth === 16 ? v >> 8 : v;
          a = bitDepth === 16 ? av >> 8 : av;
        } else if (colorType === 6) {
          const rv = readSample(row, x * 4), gv = readSample(row, x * 4 + 1), bv = readSample(row, x * 4 + 2), av = readSample(row, x * 4 + 3);
          r = bitDepth === 16 ? rv >> 8 : rv; g = bitDepth === 16 ? gv >> 8 : gv;
          b = bitDepth === 16 ? bv >> 8 : bv; a = bitDepth === 16 ? av >> 8 : av;
        }
        rgba[out] = r; rgba[out + 1] = g; rgba[out + 2] = b; rgba[out + 3] = a;
      }
      prev = row;
    }
  }
  return { width, height, data: rgba };
}

module.exports = { decodePng };
