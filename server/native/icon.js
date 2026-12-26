// SPDX-License-Identifier: GPL-3.0-or-later
// Owner: Time And Time Studio
// Icon conversion helpers shared by native exports: PNG encode/decode,
// square center-crop and high-quality area-average resampling.
'use strict';

const zlib = require('node:zlib');
const { decodePng } = require('./png');

const ANDROID_DENSITIES = {
  mdpi: 48,
  hdpi: 72,
  xhdpi: 96,
  xxhdpi: 144,
  xxxhdpi: 192,
};

const WINDOWS_ICON_SIZES = [16, 32, 48, 256];

// Linux/XDG icon theme standard sizes used for Wayland toplevel icons.
const LINUX_ICON_SIZES = [16, 24, 32, 48, 64, 96, 128, 256];

let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function encodePng(width, height, rgba) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid PNG dimensions');
  }
  if (!Buffer.isBuffer(rgba) && !(rgba instanceof Uint8Array)) throw new Error('PNG pixels must be a buffer');
  if (rgba.length < width * height * 4) throw new Error('PNG pixel buffer is too small');
  const stride = width * 4;
  const filtered = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    filtered[y * (stride + 1)] = 0; // filter type 0 (None)
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(filtered, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(filtered, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Center-crop a square from a decoded RGBA image and resample to size x size
// using an area-average filter with premultiplied alpha (downscale and upscale).
function resizeSquareRgba(rgba, width, height, size) {
  if (!Number.isInteger(size) || size <= 0) throw new Error('Invalid icon size');
  const side = Math.min(width, height);
  const sx0 = (width - side) / 2;
  const sy0 = (height - side) / 2;
  const out = Buffer.alloc(size * size * 4);
  const scale = side / size;
  for (let dy = 0; dy < size; dy++) {
    const y0 = sy0 + dy * scale;
    const y1 = sy0 + (dy + 1) * scale;
    const iy0 = Math.max(0, Math.floor(y0));
    const iy1 = Math.min(height, Math.ceil(y1));
    for (let dx = 0; dx < size; dx++) {
      const x0 = sx0 + dx * scale;
      const x1 = sx0 + (dx + 1) * scale;
      const ix0 = Math.max(0, Math.floor(x0));
      const ix1 = Math.min(width, Math.ceil(x1));
      let sr = 0, sg = 0, sb = 0, sa = 0, weight = 0;
      for (let sy = iy0; sy < iy1; sy++) {
        const wy = Math.min(y1, sy + 1) - Math.max(y0, sy);
        if (wy <= 0) continue;
        for (let sx = ix0; sx < ix1; sx++) {
          const wx = Math.min(x1, sx + 1) - Math.max(x0, sx);
          if (wx <= 0) continue;
          const w = wx * wy;
          const i = (sy * width + sx) * 4;
          const a = rgba[i + 3] / 255;
          sr += rgba[i] * a * w;
          sg += rgba[i + 1] * a * w;
          sb += rgba[i + 2] * a * w;
          sa += rgba[i + 3] * w;
          weight += w;
        }
      }
      const o = (dy * size + dx) * 4;
      if (weight > 0) {
        const alpha = sa / weight;
        const a = alpha / 255;
        if (alpha > 0 && a > 1e-6) {
          out[o] = Math.max(0, Math.min(255, Math.round((sr / weight) / a)));
          out[o + 1] = Math.max(0, Math.min(255, Math.round((sg / weight) / a)));
          out[o + 2] = Math.max(0, Math.min(255, Math.round((sb / weight) / a)));
          out[o + 3] = Math.max(0, Math.min(255, Math.round(alpha)));
        } else {
          out[o] = 0; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 0;
        }
      }
    }
  }
  return out;
}

function decodeIcon(pngBuffer) {
  if (!Buffer.isBuffer(pngBuffer)) pngBuffer = Buffer.from(pngBuffer);
  const decoded = decodePng(pngBuffer);
  return decoded;
}

function iconPngAtSize(pngBuffer, size) {
  const decoded = decodeIcon(pngBuffer);
  return encodePng(size, size, resizeSquareRgba(decoded.data, decoded.width, decoded.height, size));
}

function androidIconMap(pngBuffer) {
  const map = new Map();
  for (const [density, size] of Object.entries(ANDROID_DENSITIES)) {
    map.set(density, { size, png: iconPngAtSize(pngBuffer, size) });
  }
  return map;
}

module.exports = {
  ANDROID_DENSITIES, WINDOWS_ICON_SIZES, LINUX_ICON_SIZES,
  crc32, encodePng, resizeSquareRgba, decodeIcon, iconPngAtSize, androidIconMap,
};
