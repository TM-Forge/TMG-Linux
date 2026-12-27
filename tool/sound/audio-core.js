// SPDX-License-Identifier: GPL-3.0-or-later
// Owner: Time And Time Studio
// Sound Tool pure audio core: WAV I/O, clip edits, song model and offline mix.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./synth-engines.js'));
  else root.TmgSoundCore = factory(root.TmgSynthEngines);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Engines) {
  'use strict';

  const RECORD_RATE = 48000;
  const SONG_VERSION = 1;
  const TAU = Math.PI * 2;

  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  function finite(x, d) { return typeof x === 'number' && Number.isFinite(x) ? x : d; }

  // ------------------------------- WAV -------------------------------------
  function encodeWav16(samples, options = {}) {
    const sampleRate = options.sampleRate || RECORD_RATE;
    const channels = options.channels || 1;
    const frames = Math.floor(samples.length / channels);
    const dataSize = frames * channels * 2;
    const out = new Uint8Array(44 + dataSize);
    const dv = new DataView(out.buffer);
    function writeStr(off, s) { for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i); }
    writeStr(0, 'RIFF');
    dv.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true);
    dv.setUint16(22, channels, true);
    dv.setUint32(24, sampleRate, true);
    dv.setUint32(28, sampleRate * channels * 2, true);
    dv.setUint16(32, channels * 2, true);
    dv.setUint16(34, 16, true);
    writeStr(36, 'data');
    dv.setUint32(40, dataSize, true);
    let p = 44;
    for (let i = 0; i < frames * channels; i++) {
      const v = clamp(finite(samples[i], 0), -1, 1);
      dv.setInt16(p, Math.round(v * 32767), true);
      p += 2;
    }
    return out;
  }

  function decodeWav(buffer) {
    const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    function str(off, len) { let s = ''; for (let i = 0; i < len; i++) s += String.fromCharCode(u8[off + i]); return s; }
    if (u8.length < 12 || str(0, 4) !== 'RIFF' || str(8, 4) !== 'WAVE') throw new Error('Invalid WAV file header');
    let pos = 12;
    let fmt = null;
    const dataParts = [];
    while (pos + 8 <= u8.length) {
      const id = str(pos, 4);
      const size = dv.getUint32(pos + 4, true);
      const start = pos + 8;
      const end = Math.min(u8.length, start + size);
      if (id === 'fmt ' && end - start >= 16) {
        let tag = dv.getUint16(start, true);
        const channels = dv.getUint16(start + 2, true);
        const sampleRate = dv.getUint32(start + 4, true);
        const bits = dv.getUint16(start + 14, true);
        if (tag === 0xfffe && end - start >= 40) tag = dv.getUint16(start + 24, true);
        fmt = { tag, channels, sampleRate, bits };
      } else if (id === 'data') {
        dataParts.push(u8.subarray(start, end));
      }
      pos = start + size + (size & 1);
    }
    if (!fmt) throw new Error('WAV missing fmt chunk');
    if (!dataParts.length) throw new Error('WAV missing data chunk');
    const total = dataParts.reduce((s, p) => s + p.length, 0);
    const data = new Uint8Array(total);
    let dp = 0;
    for (const part of dataParts) { data.set(part, dp); dp += part.length; }
    const ddv = new DataView(data.buffer);
    const { tag, channels, sampleRate, bits } = fmt;
    if (channels !== 1 && channels !== 2) throw new Error(`Unsupported WAV channel count: ${channels}`);
    if (!(sampleRate > 0 && sampleRate <= 192000)) throw new Error(`Unsupported WAV sample rate: ${sampleRate}`);
    const bps = bits / 8;
    let samples;
    if (tag === 1) {
      if (![8, 16, 24, 32].includes(bits) || !Number.isInteger(bps)) throw new Error(`Unsupported PCM bit depth: ${bits}`);
      const frameBytes = channels * bps;
      const frames = Math.floor(data.length / frameBytes);
      samples = new Float32Array(frames * channels);
      let p = 0;
      for (let i = 0; i < frames * channels; i++) {
        let v;
        if (bits === 8) v = (data[p] - 128) / 128;
        else if (bits === 16) { v = ddv.getInt16(p, true) / 32768; }
        else if (bits === 24) {
          let x = data[p] | (data[p + 1] << 8) | (data[p + 2] << 16);
          if (x & 0x800000) x |= ~0xffffff;
          v = x / 8388608;
        } else { v = ddv.getInt32(p, true) / 2147483648; }
        p += bps;
        samples[i] = v;
      }
      return { sampleRate, channels, frames, samples };
    }
    if (tag === 3) {
      if (bits !== 32) throw new Error('Only 32-bit float WAV is supported');
      const frameBytes = channels * 4;
      const frames = Math.floor(data.length / frameBytes);
      samples = new Float32Array(frames * channels);
      for (let i = 0; i < frames * channels; i++) {
        const v = ddv.getFloat32(i * 4, true);
        samples[i] = Number.isFinite(v) ? clamp(v, -1, 1) : 0;
      }
      return { sampleRate, channels, frames, samples };
    }
    throw new Error(`Unsupported WAV format tag ${tag}`);
  }

  function resampleLinear(samples, srcRate, srcChannels, dstRate, dstChannels) {
    if (srcRate === dstRate && srcChannels === dstChannels) return new Float32Array(samples);
    const srcFrames = Math.floor(samples.length / srcChannels);
    const dstFrames = Math.max(1, Math.round(srcFrames * dstRate / srcRate));
    const out = new Float32Array(dstFrames * dstChannels);
    const ratio = srcRate / dstRate;
    for (let i = 0; i < dstFrames; i++) {
      const pos = i * ratio;
      const i0 = clamp(Math.floor(pos), 0, Math.max(0, srcFrames - 1));
      const i1 = Math.min(srcFrames - 1, i0 + 1);
      const frac = pos - i0;
      for (let ch = 0; ch < dstChannels; ch++) {
        const sch = ch < srcChannels ? ch : 0;
        const s0 = srcFrames ? samples[i0 * srcChannels + sch] : 0;
        const s1 = srcFrames ? samples[i1 * srcChannels + sch] : 0;
        out[i * dstChannels + ch] = s0 + (s1 - s0) * frac;
      }
    }
    return out;
  }

  function toStereo(samples, channels) {
    if (channels === 2) return new Float32Array(samples);
    const frames = Math.floor(samples.length / channels);
    const out = new Float32Array(frames * 2);
    for (let i = 0; i < frames; i++) {
      const v = samples[i * channels];
      out[i * 2] = v; out[i * 2 + 1] = v;
    }
    return out;
  }

  function mixToMono(samples, channels) {
    if (channels === 1) return new Float32Array(samples);
    const frames = Math.floor(samples.length / channels);
    const out = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      let s = 0;
      for (let ch = 0; ch < channels; ch++) s += samples[i * channels + ch];
      out[i] = s / channels;
    }
    return out;
  }

  // ------------------------------ Clip edits -------------------------------
  function trimClip(samples, channels, sampleRate, startSec, endSec) {
    const start = clamp(Math.floor(startSec * sampleRate) * channels, 0, samples.length);
    const end = clamp(Math.floor(endSec * sampleRate) * channels, start, samples.length);
    return new Float32Array(samples.subarray(start, end));
  }
  function fadeClip(samples, channels, sampleRate, fadeInSec = 0, fadeOutSec = 0) {
    const out = new Float32Array(samples);
    const frames = Math.floor(out.length / channels);
    const fin = clamp(Math.floor(fadeInSec * sampleRate), 0, frames);
    const fout = clamp(Math.floor(fadeOutSec * sampleRate), 0, frames);
    for (let i = 0; i < fin; i++) {
      const g = i / fin;
      for (let ch = 0; ch < channels; ch++) out[i * channels + ch] *= g;
    }
    for (let i = 0; i < fout; i++) {
      const g = i / fout;
      const idx = (frames - 1 - i) * channels;
      for (let ch = 0; ch < channels; ch++) out[idx + ch] *= g;
    }
    return out;
  }
  function gainClip(samples, factor) {
    const out = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) out[i] = clamp(samples[i] * factor, -1, 1);
    return out;
  }
  function normalizeClip(samples, targetPeak = 0.95) {
    let peak = 0;
    for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
    if (peak <= 1e-9) return new Float32Array(samples);
    const g = clamp(targetPeak, 0.01, 1) / peak;
    return gainClip(samples, g);
  }
  function reverseClip(samples, channels) {
    const out = new Float32Array(samples.length);
    const frames = Math.floor(samples.length / channels);
    for (let i = 0; i < frames; i++) {
      for (let ch = 0; ch < channels; ch++) out[i * channels + ch] = samples[(frames - 1 - i) * channels + ch];
    }
    return out;
  }

  // Apply VoiceDenoiser to mono 48 kHz audio and compensate its 2048-sample
  // (SIZE 1024 + LOOKAHEAD 1024) latency so clips stay on grid.
  function denoiseClip(samples, channels, sampleRate, VoiceDenoiserClass, options = {}) {
    if (!VoiceDenoiserClass) throw new Error('VoiceDenoiser class is required');
    if (sampleRate !== 48000) throw new Error('Voice denoise requires 48000 Hz audio');
    const frames = Math.floor(samples.length / channels);
    const mono = mixToMono(samples, channels);
    const dsp = new VoiceDenoiserClass(48000, options);
    const latency = dsp.latencySamples || 2048;
    const padded = new Float32Array(frames + latency);
    padded.set(mono);
    const outMono = new Float32Array(frames + latency);
    const block = 128;
    for (let i = 0; i < padded.length; i += block) {
      const chunk = padded.slice(i, Math.min(padded.length, i + block));
      const processed = dsp.process(chunk);
      outMono.set(processed.subarray(0, Math.min(processed.length, outMono.length - i)), i);
    }
    dsp.destroy();
    // Compensate by dropping the latency prefix and keeping original length.
    const aligned = outMono.subarray(latency, latency + frames);
    if (channels === 1) return new Float32Array(aligned);
    const out = new Float32Array(frames * channels);
    for (let i = 0; i < frames; i++) {
      for (let ch = 0; ch < channels; ch++) out[i * channels + ch] = aligned[i];
    }
    return out;
  }

  function denoiseBufferMono(samples, VoiceDenoiserClass, options = {}) {
    // 48 kHz mono in/out helper that pads/aligns internally for arbitrary length.
    if (!VoiceDenoiserClass) throw new Error('VoiceDenoiser class is required');
    const dsp = new VoiceDenoiserClass(48000, options);
    const out = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i += 128) {
      const chunk = samples.slice(i, Math.min(samples.length, i + 128));
      const res = dsp.process(chunk);
      out.set(res.subarray(0, chunk.length), i);
    }
    dsp.destroy();
    return out;
  }

  // ------------------------------ Song model -------------------------------
  function defaultSong() {
    return {
      format: 'tmsong', version: SONG_VERSION,
      name: 'Untitled Song',
      tempo: 120,
      timeSignature: [4, 4],
      loop: { enabled: false, startBeat: 0, endBeat: 16 },
      metronome: true,
      output: { mono: false },
      customPresets: {},
      tracks: [
        { id: 'track-1', name: 'Piano', presetId: 'gm-1', params: {}, volume: 0.8, pan: 0, mute: false, solo: false, reverb: 0.18, delay: 0.08, notes: [] },
        { id: 'track-2', name: 'Strings', presetId: 'gm-49', params: {}, volume: 0.55, pan: 0, mute: false, solo: false, reverb: 0.25, delay: 0.05, notes: [] },
        { id: 'track-3', name: 'Drums', presetId: 'gm-119', params: {}, volume: 0.8, pan: 0, mute: false, solo: false, reverb: 0.08, delay: 0, notes: [] },
      ],
      clips: [],
      drumPatterns: {},
    };
  }

  function normalizeSong(input) {
    const base = defaultSong();
    if (!input || typeof input !== 'object') return base;
    const song = JSON.parse(JSON.stringify(input));
    song.format = 'tmsong'; song.version = SONG_VERSION;
    song.name = typeof song.name === 'string' && song.name ? song.name : base.name;
    song.tempo = clamp(finite(song.tempo, 120), 20, 300);
    song.timeSignature = Array.isArray(song.timeSignature) && song.timeSignature.length === 2 ? song.timeSignature : [4, 4];
    song.loop = Object.assign({}, base.loop, song.loop && typeof song.loop === 'object' ? song.loop : {});
    song.loop.startBeat = Math.max(0, finite(song.loop.startBeat, 0));
    song.loop.endBeat = Math.max(song.loop.startBeat + 1, finite(song.loop.endBeat, 16));
    song.metronome = song.metronome !== false;
    song.output = Object.assign({ mono: false }, song.output || {});
    song.customPresets = song.customPresets && typeof song.customPresets === 'object' ? song.customPresets : {};
    if (!Array.isArray(song.tracks) || !song.tracks.length) song.tracks = base.tracks;
    song.tracks = song.tracks.map((t, i) => {
      const nt = Object.assign({ id: 'track-' + (i + 1), name: 'Track ' + (i + 1), presetId: 'gm-1', params: {}, volume: 0.8, pan: 0, mute: false, solo: false, reverb: 0.15, delay: 0.05, notes: [] }, t);
      nt.id = String(nt.id); nt.name = String(nt.name);
      nt.volume = clamp(finite(nt.volume, 0.8), 0, 2);
      nt.pan = clamp(finite(nt.pan, 0), -1, 1);
      nt.reverb = clamp(finite(nt.reverb, 0), 0, 1);
      nt.delay = clamp(finite(nt.delay, 0), 0, 1);
      nt.params = nt.params && typeof nt.params === 'object' ? nt.params : {};
      if (!Array.isArray(nt.notes)) nt.notes = [];
      nt.notes = nt.notes.filter(n => n && typeof n === 'object').map((n, j) => {
        const note = {
          id: String(n.id || `n-${i}-${j}`),
          pitch: clamp(Math.round(finite(n.pitch, 60)), 0, 127),
          start: Math.max(0, finite(n.start, 0)),
          duration: Math.max(0.01, finite(n.duration, 0.5)),
          velocity: clamp(finite(n.velocity, 0.8), 0.05, 1),
        };
        if (typeof n.clipId === 'string' && n.clipId) {
          note.clipId = n.clipId;
          // Per-note trim (seconds cut from start/end of the clip's effective
          // segment) and note-level fade in/out, non-destructive on the clip.
          note.clipTrimStart = Math.max(0, finite(n.clipTrimStart, 0));
          note.clipTrimEnd = Math.max(0, finite(n.clipTrimEnd, 0));
          note.clipFadeIn = Math.max(0, finite(n.clipFadeIn, 0));
          note.clipFadeOut = Math.max(0, finite(n.clipFadeOut, 0));
        }
        return note;
      });
      return nt;
    });
    if (!Array.isArray(song.clips)) song.clips = [];
    song.clips = song.clips.filter(c => c && typeof c === 'object').map((c, i) => ({
      id: String(c.id || `clip-${i + 1}`),
      name: String(c.name || `Clip ${i + 1}`),
      startBeat: Math.max(0, finite(c.startBeat, 0)),
      offsetSec: Math.max(0, finite(c.offsetSec, 0)),
      durationSec: Math.max(0.01, finite(c.durationSec, 1)),
      gain: clamp(finite(c.gain, 1), 0, 4),
      fadeIn: Math.max(0, finite(c.fadeIn, 0)),
      fadeOut: Math.max(0, finite(c.fadeOut, 0)),
      pan: clamp(finite(c.pan, 0), -1, 1),
      denoise: c.denoise === true,
      sampleRate: finite(c.sampleRate, 48000),
      channels: c.channels === 2 ? 2 : 1,
      path: typeof c.path === 'string' ? c.path : undefined,
      samples: c.samples instanceof Float32Array ? c.samples : undefined,
    }));
    return song;
  }

  function resolveInstrument(song, track) {
    let id = track.presetId || 'gm-1';
    let base = null;
    if (song && song.customPresets && song.customPresets[id]) {
      const custom = song.customPresets[id];
      base = findInstrument(custom.baseId || 'gm-1');
      if (!base) base = Engines.GM_INSTRUMENTS[0];
      return { id, name: custom.name || base.name, engine: custom.engine || base.engine, params: Engines.normalizeParams(custom.engine || base.engine, Object.assign({}, base.params, custom.params || {})) };
    }
    base = findInstrument(id);
    if (!base) base = Engines.GM_INSTRUMENTS[0];
    return { id, name: base.name, engine: base.engine, params: Engines.normalizeParams(base.engine, Object.assign({}, base.params, track.params || {})) };
  }

  function findInstrument(id) {
    if (typeof id === 'number') return Engines.presetForProgram(id);
    if (typeof id !== 'string') return null;
    const gm = /^gm-(\d+)$/.exec(id);
    if (gm) return Engines.presetForProgram(Number(gm[1]));
    return Engines.CHINESE_INSTRUMENTS.find(i => i.id === id) || null;
  }

  function allInstruments() {
    return Engines.GM_INSTRUMENTS.concat(Engines.CHINESE_INSTRUMENTS.map(c => ({ id: c.id, name: c.name, engine: c.engine, params: c.params, chinese: true })));
  }

  // --------------------------- Mixing / effects ----------------------------
  function applyDelay(buffer, channels, sampleRate, mix, delaySec = 0.28, feedback = 0.28) {
    if (mix <= 0) return;
    const delay = Math.max(1, Math.floor(delaySec * sampleRate));
    const frames = Math.floor(buffer.length / channels);
    const wetL = new Float32Array(frames), wetR = new Float32Array(frames);
    const tmpL = new Float32Array(delay), tmpR = new Float32Array(delay);
    let idx = 0;
    for (let i = 0; i < frames; i++) {
      const dl = tmpL[idx], dr = tmpR[idx];
      wetL[i] = dl; wetR[i] = dr;
      const inL = buffer[i * channels] + dl * feedback;
      const inR = buffer[i * channels + (channels > 1 ? 1 : 0)] + dr * feedback;
      tmpL[idx] = inL; tmpR[idx] = inR;
      idx++; if (idx >= delay) idx = 0;
    }
    for (let i = 0; i < frames; i++) {
      buffer[i * channels] += wetL[i] * mix * 0.55;
      if (channels > 1) buffer[i * channels + 1] += wetR[i] * mix * 0.55;
    }
  }

  function applyReverb(buffer, channels, sampleRate, mix) {
    if (mix <= 0) return;
    const frames = Math.floor(buffer.length / channels);
    const combs = [0.0297, 0.0371, 0.0411, 0.0437];
    const feedback = 0.72;
    const wet = new Float32Array(frames * channels);
    for (const base of combs) {
      const d = Math.max(1, Math.floor(base * sampleRate));
      const buf = new Float32Array(d);
      let p = 0;
      const damp = 0.4;
      let lp = 0;
      for (let i = 0; i < frames; i++) {
        const out = buf[p];
        lp = out * (1 - damp) + lp * damp;
        const inL = buffer[i * channels];
        const inR = channels > 1 ? buffer[i * channels + 1] : inL;
        buf[p] = (inL + inR) * 0.5 + lp * feedback;
        p++; if (p >= d) p = 0;
        wet[i * channels] += out * 0.25;
        if (channels > 1) wet[i * channels + 1] += out * 0.25;
      }
    }
    for (let i = 0; i < buffer.length; i++) buffer[i] += wet[i] * mix * 0.6;
  }

  function panGains(pan) {
    const angle = (clamp(pan, -1, 1) + 1) * Math.PI / 4;
    return [Math.cos(angle), Math.sin(angle)];
  }

  function buildClipStereo(c, readyClips, VoiceDenoiserClass) {
    let samples = c.samples || readyClips.get(c.id);
    if (!samples) return null;
    if (samples instanceof Array) samples = Float32Array.from(samples);
    let channels = c.channels;
    let rate = c.sampleRate || RECORD_RATE;
    if (rate !== RECORD_RATE) {
      samples = resampleLinear(samples, rate, channels, RECORD_RATE, channels);
      rate = RECORD_RATE;
    }
    const offsetFrames = Math.floor(c.offsetSec * rate) * channels;
    const durFrames = Math.floor(c.durationSec * rate) * channels;
    let seg = new Float32Array(Math.max(0, Math.min(samples.length - offsetFrames, durFrames)));
    for (let i = 0; i < seg.length; i++) seg[i] = samples[offsetFrames + i] || 0;
    if (c.denoise && VoiceDenoiserClass) {
      seg = denoiseClip(seg, channels, RECORD_RATE, VoiceDenoiserClass);
    }
    seg = fadeClip(seg, channels, RECORD_RATE, c.fadeIn, c.fadeOut);
    seg = gainClip(seg, c.gain);
    return toStereo(seg, channels);
  }

  function renderSong(inputSong, options = {}) {
    const song = normalizeSong(inputSong);
    const sampleRate = options.sampleRate || RECORD_RATE;
    const beatSec = 60 / song.tempo;
    const clipById = new Map(song.clips.map(c => [c.id, c]));
    const attachedClipIds = new Set();
    let maxBeat = song.loop.endBeat || 4;
    let anyTrack = false;
    for (const t of song.tracks) {
      for (const n of t.notes) {
        anyTrack = true;
        maxBeat = Math.max(maxBeat, n.start + n.duration);
        if (n.clipId) {
          attachedClipIds.add(n.clipId);
          const c = clipById.get(n.clipId);
          if (c) {
            const ts = Math.max(0, finite(n.clipTrimStart, 0));
            const te = Math.max(0, finite(n.clipTrimEnd, 0));
            const eff = Math.max(0, c.durationSec - ts - te);
            maxBeat = Math.max(maxBeat, n.start + eff / beatSec);
          }
        }
      }
    }
    let maxClipEndSec = 0;
    for (const c of song.clips) {
      if (attachedClipIds.has(c.id)) continue;
      maxClipEndSec = Math.max(maxClipEndSec, c.startBeat * beatSec + c.durationSec);
    }
    const totalFrames = Math.max(1, Math.ceil(Math.max(maxBeat * beatSec + 0.8, maxClipEndSec + 0.2, 0.5) * sampleRate));
    const master = new Float32Array(totalFrames * 2);
    const soloAny = song.tracks.some(t => t.solo);
    const readyClips = options.preparedClips || new Map();
    const VoiceDenoiserClass = options.VoiceDenoiser || null;
    const clipStereoCache = new Map();
    const noteStereoCache = new Map();
    function baseClipStereo(clipId) {
      if (!clipId) return null;
      if (clipStereoCache.has(clipId)) return clipStereoCache.get(clipId);
      const c = clipById.get(clipId);
      const stereo = c ? buildClipStereo(c, readyClips, VoiceDenoiserClass) : null;
      clipStereoCache.set(clipId, stereo);
      return stereo;
    }
    function noteClipStereo(note) {
      if (!note || !note.clipId) return null;
      const base = baseClipStereo(note.clipId);
      if (!base) return null;
      const baseFrames = Math.floor(base.length / 2);
      const baseDur = baseFrames / RECORD_RATE;
      const trimStart = clamp(finite(note.clipTrimStart, 0), 0, baseDur);
      const trimEnd = clamp(finite(note.clipTrimEnd, 0), 0, Math.max(0, baseDur - trimStart));
      const remaining = Math.max(0, baseDur - trimStart - trimEnd);
      const fadeIn = clamp(finite(note.clipFadeIn, 0), 0, remaining);
      const fadeOut = clamp(finite(note.clipFadeOut, 0), 0, remaining);
      const key = [note.clipId, trimStart, trimEnd, fadeIn, fadeOut].join('|');
      if (noteStereoCache.has(key)) return noteStereoCache.get(key);
      const startFrame = Math.floor(trimStart * RECORD_RATE);
      const endFrame = Math.min(baseFrames, baseFrames - Math.ceil(trimEnd * RECORD_RATE));
      let stereo;
      if (endFrame <= startFrame) {
        stereo = new Float32Array(0);
      } else {
        stereo = base.slice(startFrame * 2, endFrame * 2);
        if (fadeIn > 0 || fadeOut > 0) stereo = fadeClip(stereo, 2, RECORD_RATE, fadeIn, fadeOut);
      }
      noteStereoCache.set(key, stereo);
      return stereo;
    }

    // Clips (recorded / imported audio) are mixed into the master bus unless
    // they are attached to notes (then the note triggers them on its track).
    for (const c of song.clips) {
      if (attachedClipIds.has(c.id)) continue;
      const stereo = buildClipStereo(c, readyClips, VoiceDenoiserClass);
      if (!stereo) continue;
      const [gl, gr] = panGains(c.pan);
      const startFrame = Math.floor(c.startBeat * beatSec * RECORD_RATE);
      for (let i = 0; i < stereo.length / 2; i++) {
        const f = startFrame + i;
        if (f >= totalFrames) break;
        master[f * 2] += stereo[i * 2] * gl;
        master[f * 2 + 1] += stereo[i * 2 + 1] * gr;
      }
    }

    let renderedNotes = 0;
    for (const track of song.tracks) {
      if (track.mute || (soloAny && !track.solo)) continue;
      const inst = resolveInstrument(song, track);
      const trackBuf = new Float32Array(totalFrames * 2);
      const synthNotes = [];
      for (const note of track.notes) {
        const stereo = noteClipStereo(note);
        if (stereo) {
          // Recorded / imported sample attached to a note: play the clip as a
          // one-shot layer on this track, scaled by the note velocity.
          const startFrame = Math.floor(note.start * beatSec * RECORD_RATE);
          const vel = clamp(note.velocity, 0, 1);
          for (let i = 0; i < stereo.length / 2; i++) {
            const f = startFrame + i;
            if (f >= totalFrames) break;
            trackBuf[f * 2] += stereo[i * 2] * vel;
            trackBuf[f * 2 + 1] += stereo[i * 2 + 1] * vel;
          }
          renderedNotes++;
        } else {
          synthNotes.push(note);
        }
      }
      const events = synthNotes.map(n => {
        const startFrame = Math.floor(n.start * beatSec * RECORD_RATE);
        const endFrame = startFrame + Math.max(1, Math.floor(n.duration * beatSec * RECORD_RATE));
        return { note: n, startFrame, endFrame, freq: Engines.midiToFreq(n.pitch) };
      }).sort((a, b) => a.startFrame - b.startFrame);
      let evIndex = 0;
      const active = [];
      const block = 128;
      const blockOut = new Float32Array(block * 2);
      for (let frame = 0; frame < totalFrames; frame += block) {
        const frames = Math.min(block, totalFrames - frame);
        while (evIndex < events.length && events[evIndex].startFrame <= frame + frames - 1) {
          const ev = events[evIndex++];
          const voice = Engines.createVoice({
            engine: inst.engine,
            params: inst.params,
            freq: ev.freq,
            velocity: ev.note.velocity,
            sampleRate: RECORD_RATE,
            midi: ev.note.pitch,
            id: renderedNotes + 1,
          });
          active.push({ voice, endFrame: ev.endFrame, offset: ev.startFrame - frame, released: false });
          renderedNotes++;
        }
        blockOut.fill(0);
        for (let v = active.length - 1; v >= 0; v--) {
          const a = active[v];
          if (frame + frames > a.endFrame && !a.released) { a.voice.noteOff(); a.released = true; }
          const vbuf = new Float32Array(frames * 2);
          const done = a.voice.renderBlock(vbuf, frames, 2);
          // Place at zero offset; notes starting inside this block use their offset
          // by having waited until the next block when partial. To keep precision
          // for notes starting inside a block, shift their buffer when first added.
          if (a.offset > 0) {
            for (let i = frames - 1; i >= a.offset; i--) {
              vbuf[i * 2] = vbuf[(i - a.offset) * 2];
              vbuf[i * 2 + 1] = vbuf[(i - a.offset) * 2 + 1];
            }
            for (let i = 0; i < a.offset * 2; i++) vbuf[i] = 0;
            a.offset = 0;
          }
          for (let i = 0; i < frames * 2; i++) trackBuf[(frame * 2) + i] += vbuf[i];
          if (done) active.splice(v, 1);
        }
      }
      applyDelay(trackBuf, 2, RECORD_RATE, track.delay);
      applyReverb(trackBuf, 2, RECORD_RATE, track.reverb);
      const [gl, gr] = panGains(track.pan);
      const vol = track.volume;
      for (let i = 0; i < totalFrames; i++) {
        master[i * 2] += trackBuf[i * 2] * vol * gl;
        master[i * 2 + 1] += trackBuf[i * 2 + 1] * vol * gr;
      }
    }

    // Remove DC / prevent clipping while preserving the relative mix.
    let peak = 0;
    for (let i = 0; i < master.length; i++) {
      if (!Number.isFinite(master[i])) master[i] = 0;
      peak = Math.max(peak, Math.abs(master[i]));
    }
    if (peak > 0.98) {
      const scale = 0.98 / peak;
      for (let i = 0; i < master.length; i++) master[i] *= scale;
      peak = 0.98;
    }
    const frames = totalFrames;
    return {
      samples: master,
      sampleRate: RECORD_RATE,
      channels: 2,
      frames,
      durationSec: frames / RECORD_RATE,
      peak,
      noteCount: renderedNotes,
      anyNotes: anyTrack || song.clips.length > 0,
    };
  }

  function exportSongWav(song, options = {}) {
    const rendered = renderSong(song, options);
    let samples = rendered.samples;
    let channels = 2;
    if (options.mono || (song.output && song.output.mono)) {
      samples = mixToMono(samples, 2);
      channels = 1;
    }
    const wav = encodeWav16(samples, { sampleRate: RECORD_RATE, channels });
    return { wav, ...rendered, channels, wavSize: wav.length };
  }

  function serializeSong(song) {
    const norm = normalizeSong(song);
    // Clips reference raw files in sound/clips; inline samples are omitted.
    const out = JSON.parse(JSON.stringify(norm, (key, value) => key === 'samples' && value instanceof Float32Array ? undefined : value));
    return out;
  }

  return {
    RECORD_RATE, SONG_VERSION,
    encodeWav16, decodeWav, resampleLinear, toStereo, mixToMono,
    trimClip, fadeClip, gainClip, normalizeClip, reverseClip, denoiseClip, denoiseBufferMono,
    defaultSong, normalizeSong, resolveInstrument, findInstrument, allInstruments,
    renderSong, exportSongWav, serializeSong, applyDelay, applyReverb,
  };
});
