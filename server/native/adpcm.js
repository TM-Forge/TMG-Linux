// Owner: Time And Time Studio
// IMA ADPCM encoder/decoder and WAV parser used by the native asset pack.
'use strict';

const IMA_STEP = [7,8,9,10,11,12,13,14,16,17,19,21,23,25,28,31,34,37,41,45,50,55,60,66,73,80,88,97,107,118,130,143,157,173,190,209,230,253,279,307,337,371,408,449,494,544,598,658,724,796,876,963,1060,1166,1282,1411,1552,1707,1878,2066,2272,2499,2749,3024,3327,3660,4026,4428,4871,5358,5894,6484,7132,7845,8630,9493,10442,11487,12635,13899,15289,16818,18500,20350,22385,24623,27086,29794,32767];
const IMA_INDEX = [-1,-1,-1,-1,2,4,6,8,-1,-1,-1,-1,2,4,6,8];

function parseWav(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  if (buffer.length < 12 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Invalid WAV RIFF/WAVE header');
  }
  let pos = 12;
  let format = null;
  let dataChunks = [];
  while (pos + 8 <= buffer.length) {
    const id = buffer.toString('ascii', pos, pos + 4);
    const size = buffer.readUInt32LE(pos + 4);
    const start = pos + 8;
    const end = Math.min(buffer.length, start + size);
    if (id === 'fmt ' && end - start >= 16) {
      let formatTag = buffer.readUInt16LE(start);
      const channels = buffer.readUInt16LE(start + 2);
      const sampleRate = buffer.readUInt32LE(start + 4);
      const bitsPerSample = buffer.readUInt16LE(start + 14);
      if (formatTag === 0xfffe && end - start >= 40) formatTag = buffer.readUInt16LE(start + 24);
      format = { formatTag, channels, sampleRate, bitsPerSample };
    } else if (id === 'data') {
      dataChunks.push(buffer.subarray(start, end));
    }
    pos = start + size + (size & 1);
  }
  if (!format) throw new Error('WAV missing fmt chunk');
  if (dataChunks.length === 0) throw new Error('WAV missing data chunk');
  const { formatTag, channels, sampleRate, bitsPerSample } = format;
  if (channels !== 1 && channels !== 2) throw new Error(`Unsupported WAV channel count: ${channels}`);
  if (sampleRate <= 0 || sampleRate > 192000) throw new Error(`Unsupported WAV sample rate: ${sampleRate}`);
  const data = Buffer.concat(dataChunks);
  const bytesPerSample = bitsPerSample / 8;
  let pcm;
  if (formatTag === 1) {
    if (![8, 16, 24, 32].includes(bitsPerSample)) throw new Error(`Unsupported PCM bit depth: ${bitsPerSample}`);
    if (bytesPerSample !== Math.floor(bytesPerSample)) throw new Error('Invalid PCM bit depth');
    const frameBytes = channels * bytesPerSample;
    const frames = Math.floor(data.length / frameBytes);
    pcm = new Int16Array(frames * channels);
    let p = 0;
    for (let i = 0; i < frames * channels; i++) {
      let v;
      if (bitsPerSample === 8) v = (data[p] - 128) << 8;
      else if (bitsPerSample === 16) v = data.readInt16LE(p);
      else if (bitsPerSample === 24) {
        let x = data[p] | (data[p + 1] << 8) | (data[p + 2] << 16);
        if (x & 0x800000) x |= ~0xffffff;
        v = x >> 8;
      } else {
        v = data.readInt32LE(p) >> 16;
      }
      p += bytesPerSample;
      pcm[i] = Math.max(-32768, Math.min(32767, v));
    }
  } else if (formatTag === 3) {
    if (bitsPerSample !== 32) throw new Error('Only 32-bit float WAV is supported');
    const frameBytes = channels * 4;
    const frames = Math.floor(data.length / frameBytes);
    pcm = new Int16Array(frames * channels);
    for (let i = 0; i < frames * channels; i++) {
      const f = data.readFloatLE(i * 4);
      const s = Math.max(-1, Math.min(1, Number.isFinite(f) ? f : 0));
      pcm[i] = Math.round(s * 32767);
    }
  } else {
    throw new Error(`Unsupported WAV format tag ${formatTag}`);
  }
  return { sampleRate, channels, frames: pcm.length / channels, pcm };
}

function encodeChannel(samples, start, stride, frames) {
  // Header: int16 predictor (sample 0) + uint16 step index, then nibbles for
  // samples 1..frames-1 (low nibble = first encoded sample).
  const header = Buffer.alloc(4);
  const predictor0 = frames > 0 ? samples[start] : 0;
  header.writeInt16LE(predictor0, 0);
  let initialIndex = 0;
  if (frames > 1) {
    const firstDiff = Math.abs(samples[start + stride] - predictor0);
    let bestErr = Infinity;
    for (let idx = 0; idx < IMA_STEP.length; idx++) {
      const st = IMA_STEP[idx];
      for (let mag = 0; mag < 8; mag++) {
        let delta = st >> 3;
        if (mag & 4) delta += st;
        if (mag & 2) delta += st >> 1;
        if (mag & 1) delta += st >> 2;
        const err = Math.abs(delta - firstDiff);
        if (err < bestErr) { bestErr = err; initialIndex = idx; }
      }
    }
  }
  header.writeUInt16LE(initialIndex, 2);
  const encodedCount = frames > 0 ? frames - 1 : 0;
  const nibbles = Buffer.alloc((encodedCount + 1) >> 1);
  let predictor = predictor0;
  let index = initialIndex;
  for (let i = 1; i < frames; i++) {
    const sample = samples[start + i * stride];
    let diff = sample - predictor;
    let code = 0;
    if (diff < 0) { code = 8; diff = -diff; }
    const step = IMA_STEP[index];
    let vpdiff = step >> 3;
    if (diff >= step) { code |= 4; diff -= step; vpdiff += step; }
    if (diff >= step >> 1) { code |= 2; diff -= step >> 1; vpdiff += step >> 1; }
    if (diff >= step >> 2) { code |= 1; vpdiff += step >> 2; }
    if (code & 8) predictor -= vpdiff; else predictor += vpdiff;
    if (predictor > 32767) predictor = 32767;
    else if (predictor < -32768) predictor = -32768;
    index += IMA_INDEX[code & 7];
    if (index < 0) index = 0; else if (index > 88) index = 88;
    const j = i - 1;
    const bytePos = j >> 1;
    if ((j & 1) === 0) nibbles[bytePos] = (nibbles[bytePos] & 0xf0) | (code & 0x0f);
    else nibbles[bytePos] = (nibbles[bytePos] & 0x0f) | ((code & 0x0f) << 4);
  }
  return Buffer.concat([header, nibbles]);
}

function encodeAdpcm(wav) {
  const { channels, frames, pcm, sampleRate } = wav;
  const parts = [];
  for (let ch = 0; ch < channels; ch++) parts.push(encodeChannel(pcm, ch, channels, frames));
  return { sampleRate, channels, frames, data: Buffer.concat(parts) };
}

function decodeChannelNibbles(nibbles, frames) {
  const out = new Int16Array(frames);
  if (frames === 0) return out;
  let predictor = 0, index = 0;
  if (nibbles.length >= 4) {
    predictor = nibbles.readInt16LE(0);
    index = Math.min(88, nibbles.readUInt16LE(2));
  }
  out[0] = predictor;
  for (let i = 1; i < frames; i++) {
    const j = i - 1;
    const byte = nibbles[4 + (j >> 1)];
    const code = (j & 1) === 0 ? (byte & 0x0f) : ((byte >> 4) & 0x0f);
    const step = IMA_STEP[index];
    let diff = step >> 3;
    if (code & 4) diff += step;
    if (code & 2) diff += step >> 1;
    if (code & 1) diff += step >> 2;
    if (code & 8) predictor -= diff; else predictor += diff;
    if (predictor > 32767) predictor = 32767;
    else if (predictor < -32768) predictor = -32768;
    index += IMA_INDEX[code & 7];
    if (index < 0) index = 0; else if (index > 88) index = 88;
    out[i] = predictor;
  }
  return out;
}

function decodeAdpcm(data, channels, frames) {
  const perChannelBytes = 4 + (frames >> 1);
  if (data.length < perChannelBytes * channels) throw new Error('Truncated ADPCM data');
  const out = new Int16Array(frames * channels);
  for (let ch = 0; ch < channels; ch++) {
    const samples = decodeChannelNibbles(data.subarray(ch * perChannelBytes, (ch + 1) * perChannelBytes), frames);
    for (let i = 0; i < frames; i++) out[i * channels + ch] = samples[i];
  }
  return out;
}

module.exports = { parseWav, encodeAdpcm, decodeAdpcm };
