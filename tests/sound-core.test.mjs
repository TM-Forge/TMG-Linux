// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { VoiceDenoiser, Spectrum } from '../tool/sound/voice-denoiser.js';

const require = createRequire(import.meta.url);
const Core = require('../tool/sound/audio-core.js');
const Engines = require('../tool/sound/synth-engines.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS:', name); }
  catch (err) { console.error('FAIL:', name); console.error(err.stack || err); process.exit(1); }
}

function makeSine(seconds, freq = 440, rate = 48000, amp = 0.5) {
  const n = Math.round(seconds * rate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.sin(2 * Math.PI * freq * i / rate) * amp;
  return out;
}
function estimateFreq(samples, rate = 48000) {
  // Autocorrelation periodicity estimate on a steady section.
  const start = 6000;
  const end = Math.min(samples.length, 30000);
  let best = -1, bestLag = 0;
  for (let lag = 30; lag <= 400; lag++) {
    let dot = 0, e1 = 0, e2 = 0;
    for (let i = start; i < end; i++) {
      const a = samples[i], b = samples[i + lag];
      dot += a * b; e1 += a * a; e2 += b * b;
    }
    const c = dot / Math.sqrt(e1 * e2 + 1e-20);
    if (c > best) { best = c; bestLag = lag; }
  }
  return bestLag ? rate / bestLag : 0;
}
function rms(samples, start = 0, end = samples.length) {
  let sum = 0;
  for (let i = start; i < end; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}
function renderVoice(engine, params, freq, midi, seconds = 0.8) {
  const v = Engines.createVoice({ engine, params: Engines.normalizeParams(engine, params), freq, velocity: 0.8, sampleRate: 48000, midi, id: 3 });
  const n = Math.round(seconds * 48000);
  const out = new Float32Array(n);
  const block = new Float32Array(128 * 2);
  let frames = 0;
  while (frames < n) {
    block.fill(0);
    v.renderBlock(block, 128, 2);
    for (let i = 0; i < 128 && frames < n; i++) out[frames++] = block[i * 2];
  }
  return out;
}
function estimateFreqNear(samples, expected, rate = 48000) {
  const start = 4000;
  const end = Math.min(samples.length, 36000);
  const corr = lag => {
    let dot = 0, e1 = 0, e2 = 0;
    for (let i = start; i < end; i++) {
      const a = samples[i], b = samples[i + lag];
      dot += a * b; e1 += a * a; e2 += b * b;
    }
    return dot / Math.sqrt(e1 * e2 + 1e-20);
  };
  const guess = rate / expected;
  let best = -1, bestLag = Math.round(guess);
  for (let lag = Math.max(2, Math.floor(guess) - 8); lag <= Math.ceil(guess) + 8; lag++) {
    const c = corr(lag);
    if (c > best) { best = c; bestLag = lag; }
  }
  const y0 = corr(bestLag - 1), y1 = corr(bestLag), y2 = corr(bestLag + 1);
  const den = y0 - 2 * y1 + y2;
  const delta = Math.abs(den) > 1e-12 ? 0.5 * (y0 - y2) / den : 0;
  return rate / (bestLag + delta);
}

test('WAV 16-bit encode/decode at 48 kHz stereo and mono', () => {
  const mono = makeSine(0.05, 440, 48000, 0.5);
  const wavMono = Core.encodeWav16(mono, { sampleRate: 48000, channels: 1 });
  const decMono = Core.decodeWav(wavMono);
  assert.equal(decMono.sampleRate, 48000); assert.equal(decMono.channels, 1); assert.equal(decMono.frames, mono.length);
  let maxErr = 0;
  for (let i = 0; i < mono.length; i++) maxErr = Math.max(maxErr, Math.abs(decMono.samples[i] - mono[i]));
  assert.ok(maxErr < 1 / 32000);
  const stereo = new Float32Array(200 * 2);
  for (let i = 0; i < 200; i++) { stereo[i * 2] = i / 200 - 0.5; stereo[i * 2 + 1] = 0.25; }
  const decStereo = Core.decodeWav(Core.encodeWav16(stereo, { sampleRate: 44100, channels: 2 }));
  assert.equal(decStereo.sampleRate, 44100); assert.equal(decStereo.channels, 2); assert.equal(decStereo.frames, 200);
  assert.ok(Math.abs(decStereo.samples[1] - 0.25) < 0.001);
});

test('WAV decoder supports 8/24/32-bit PCM and 32-bit float plus multiple data chunks', () => {
  function build(tag, bits, channels, rate, dataChunks) {
    const frames = dataChunks.reduce((s, d) => s + d.length, 0) / (channels * bits / 8);
    void frames;
    const h = Buffer.alloc(12); h.write('RIFF', 0); h.writeUInt32LE(0, 4); h.write('WAVE', 8);
    const fmt = Buffer.alloc(16); fmt.writeUInt16LE(tag, 0); fmt.writeUInt16LE(channels, 2); fmt.writeUInt32LE(rate, 4);
    fmt.writeUInt32LE(rate * channels * bits / 8, 8); fmt.writeUInt16LE(channels * bits / 8, 12); fmt.writeUInt16LE(bits, 14);
    const parts = [h, Buffer.from('fmt '), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(16); return b; })(), fmt];
    for (const data of dataChunks) {
      const hdr = Buffer.alloc(8); hdr.write('data', 0); hdr.writeUInt32LE(data.length, 4);
      parts.push(hdr, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0));
    }
    const body = Buffer.concat(parts);
    body.writeUInt32LE(body.length - 8, 4);
    return body;
  }
  const u8 = Buffer.from([0x80, 0xC0, 0x40, 0x00]); // 0, 0.5, -0.5, -1
  const d8 = Core.decodeWav(build(1, 8, 1, 48000, [u8]));
  assert.equal(d8.frames, 4); assert.ok(Math.abs(d8.samples[1] - 0.5) < 0.01); assert.ok(Math.abs(d8.samples[2] + 0.5) < 0.01);
  const b24 = Buffer.alloc(6); b24.writeIntLE(4194304, 0, 3); b24.writeIntLE(-4194304, 3, 3);
  const d24 = Core.decodeWav(build(1, 24, 1, 48000, [b24]));
  assert.ok(Math.abs(d24.samples[0] - 0.5) < 0.001); assert.ok(Math.abs(d24.samples[1] + 0.5) < 0.001);
  const b32 = Buffer.alloc(8); b32.writeInt32LE(1073741824, 0); b32.writeInt32LE(-1073741824, 4);
  const d32 = Core.decodeWav(build(1, 32, 1, 48000, [b32]));
  assert.ok(Math.abs(d32.samples[0] - 0.5) < 0.001);
  const bf = Buffer.alloc(8); bf.writeFloatLE(0.25, 0); bf.writeFloatLE(-0.75, 4);
  const df = Core.decodeWav(build(3, 32, 1, 48000, [bf.subarray(0, 4), bf.subarray(4)]));
  assert.equal(df.frames, 2); assert.ok(Math.abs(df.samples[0] - 0.25) < 1e-6); assert.ok(Math.abs(df.samples[1] + 0.75) < 1e-6);
  assert.throws(() => Core.decodeWav(Buffer.from('not a wav file')), /Invalid WAV/);
});

test('resampling and clip editing operations work', () => {
  const sine = makeSine(1, 440, 44100, 0.8);
  const res = Core.resampleLinear(sine, 44100, 1, 48000, 1);
  assert.ok(Math.abs(res.length - 48000) <= 2);
  const freq = estimateFreq(res, 48000);
  assert.ok(Math.abs(freq - 440) < 12, 'resampled frequency ' + freq);
  const stereo = Core.toStereo(sine, 1);
  assert.equal(stereo.length, sine.length * 2);
  const mono = Core.mixToMono(stereo, 2);
  assert.ok(Math.abs(mono[100] - sine[100]) < 1e-6);
  const trimmed = Core.trimClip(sine, 1, 44100, 0.25, 0.5);
  assert.equal(trimmed.length, Math.floor(0.5 * 44100) - Math.floor(0.25 * 44100));
  const faded = Core.fadeClip(sine, 1, 44100, 0.1, 0.1);
  assert.ok(Math.abs(faded[0]) < 1e-6);
  assert.ok(Math.abs(faded[faded.length - 1]) < 1e-6);
  assert.ok(Math.abs(faded[22050] - sine[22050]) < 1e-6);
  const gained = Core.gainClip(sine, 0.5);
  assert.ok(Math.abs(gained[100] - sine[100] * 0.5) < 1e-6);
  const norm = Core.normalizeClip(Core.gainClip(sine, 0.1), 0.95);
  assert.ok(Math.abs(Math.max(...norm.map(Math.abs)) - 0.95) < 1e-4);
  const rev = Core.reverseClip(sine, 1);
  assert.equal(rev[0], sine[sine.length - 1]);
  assert.equal(rev[sine.length - 1], sine[0]);
});

test('GM 1-120 and 11 Chinese instruments cover all eight engines', () => {
  assert.equal(Engines.GM_INSTRUMENTS.length, 34);
  assert.equal(Engines.MAIN_GM_PROGRAMS.length, 34);
  assert.equal(Engines.presetForProgram(120).name, '120. Reverse Cymbal');
  assert.equal(Engines.CHINESE_INSTRUMENTS.length, 11);
  assert.equal(Engines.GM_NAMES.length, 120);
  assert.equal(Engines.GM_INSTRUMENTS[0].name, '1. Acoustic Grand Piano');
  assert.equal(Engines.GM_INSTRUMENTS.find(i=>i.id==='gm-119').name, '119. Synth Drum');
  assert.equal(Engines.CHINESE_INSTRUMENTS[0].name, 'Erhu');
  for (const inst of [...Engines.GM_INSTRUMENTS, ...Engines.CHINESE_INSTRUMENTS]) {
    assert.doesNotMatch(inst.name, /[\u0E00-\u0E7F]/, inst.id + ' name is English only: ' + inst.name);
  }
  assert.equal(Engines.GM_INSTRUMENTS.find(i=>i.id==='gm-119').engine, 'drum');
  assert.ok(!Engines.GM_INSTRUMENTS.some(i=>i.id==='gm-120'), 'main list is curated');
  const engines = new Set([...Engines.GM_INSTRUMENTS, ...Engines.CHINESE_INSTRUMENTS].map(i => i.engine));
  for (const e of ['karplus', 'bowed', 'wind', 'modal', 'fm', 'additive', 'subtractive', 'drum']) assert.ok(engines.has(e), e);
  const names = Engines.CHINESE_INSTRUMENTS.map(i => i.id);
  for (const id of ['erhu', 'guzheng', 'pipa', 'dizi', 'xiao', 'suona', 'yangqin', 'sheng', 'hulusi', 'gong', 'cha']) assert.ok(names.includes(id), id);
  const all = Core.allInstruments();
  assert.equal(all.length, 45);
  assert.equal(Core.findInstrument('gm-41').engine, 'bowed');
  assert.equal(Core.findInstrument('erhu').engine, 'bowed');
});

test('every GM preset and Chinese instrument renders finite audio without clipping', () => {
  const presets = [...Engines.GM_INSTRUMENTS, ...Engines.CHINESE_INSTRUMENTS];
  for (const inst of presets) {
    const v = Engines.createVoice({ engine: inst.engine, params: Engines.normalizeParams(inst.engine, inst.params), freq: 261.63, velocity: 0.8, sampleRate: 48000, midi: inst.engine === 'drum' ? 36 : 60, id: 1 });
    const buf = new Float32Array(128 * 2);
    let energy = 0, peak = 0;
    for (let b = 0; b < 24; b++) {
      buf.fill(0);
      v.renderBlock(buf, 128, 2);
      for (let i = 0; i < buf.length; i++) {
        assert.ok(Number.isFinite(buf[i]), inst.name + ' non-finite');
        peak = Math.max(peak, Math.abs(buf[i]));
        energy += buf[i] * buf[i];
      }
      if (v.done) break;
    }
    assert.ok(peak <= 1.201, inst.name + ' clips: ' + peak);
    assert.ok(energy > 1e-6 || inst.engine === 'drum' && false, inst.name + ' silent');
  }
});

test('each synth engine plays its fundamental in tune', () => {
  const checks = [
    ['karplus', { brightness: 0.5, damping: 0.997, loopGain: 0.997 }, 440],
    ['bowed', { brightness: 0.4, body: 900, bow: 0.4, decayAmt: 0.995 }, 440],
    ['wind', { brightness: 0.4, formant: 1200, breath: 0.2, reed: 0.2, decayAmt: 0.997 }, 440],
    ['modal', { modes: 1, inharmonicity: 0, damping: 0.5, tilt: 0.8 }, 440],
    ['fm', { ratio: 1, index: 0.2, indexDecay: 1, feedback: 0 }, 440],
    ['additive', { harmonics: [1, 0, 0, 0, 0, 0, 0, 0] }, 440],
    ['subtractive', { waveform: 'sine', cutoff: 4000, filterEnv: 0, resonance: 0.7, detune: 0, lfoDepth: 0 }, 440],
  ];
  for (const [engine, params, freq] of checks) {
    const v = Engines.createVoice({ engine, params: Engines.normalizeParams(engine, params), freq, velocity: 0.8, sampleRate: 48000, id: 2 });
    const out = new Float32Array(48000);
    const block = new Float32Array(128 * 2);
    let frames = 0;
    for (let b = 0; b < 120 && frames < out.length; b++) {
      block.fill(0);
      v.renderBlock(block, 128, 2);
      for (let i = 0; i < 128 && frames < out.length; i++) out[frames++] = block[i * 2];
    }
    const est = estimateFreq(out, 48000);
    const cents = 1200 * Math.log2(Math.max(1, est) / freq);
    assert.ok(Math.abs(cents) < 120, `${engine}: expected ${freq}Hz, got ${est.toFixed(2)}Hz (${cents.toFixed(1)} cents)`);
  }
  assert.equal(Engines.midiToFreq(69), 440);
  assert.ok(Math.abs(Engines.midiToFreq(60) - 261.6256) < 0.001);
  assert.equal(Engines.TUNING_REFERENCE.a4Hz, 440);
  assert.equal(Engines.TUNING_REFERENCE.standard, 'ISO 16:1975');
});

test('fractional-delay engines stay in tune across the keyboard', () => {
  const checks = [
    ['karplus', { brightness: 0.5, damping: 0.997, loopGain: 0.997 }],
    ['bowed', { brightness: 0.5, body: 400, bow: 0.4, decayAmt: 0.995, vibrato: 0 }],
    ['wind', { brightness: 0.5, formant: 1200, breath: 0.15, reed: 0.2, decayAmt: 0.996 }],
    ['modal', { modes: 1, inharmonicity: 0, damping: 0.5, tilt: 0.8 }],
    ['fm', { ratio: 1, index: 0.2, indexDecay: 1, feedback: 0 }],
    ['additive', { harmonics: [1, 0, 0, 0, 0, 0, 0, 0] }],
    ['subtractive', { waveform: 'sine', cutoff: 4000, filterEnv: 0, resonance: 0.7, detune: 0, lfoDepth: 0 }],
  ];
  for (const [engine, params] of checks) {
    for (const midi of [48, 60, 69, 72, 84]) {
      const freq = Engines.midiToFreq(midi);
      const out = renderVoice(engine, params, freq, midi, 0.7);
      const est = estimateFreqNear(out, freq);
      const cents = 1200 * Math.log2(Math.max(1, est) / freq);
      assert.ok(Math.abs(cents) < 35, `${engine} MIDI ${midi}: expected ${freq.toFixed(2)} Hz, got ${est.toFixed(2)} Hz (${cents.toFixed(1)} cents)`);
    }
  }
});

test('loop sustain uses loopGain/decayAmt and envelopes are not double-advanced', () => {
  const kp = Engines.createVoice({ engine: 'karplus', params: Engines.normalizeParams('karplus', { loopGain: 0.999, decay: 0.02 }), freq: 220, sampleRate: 48000 });
  assert.equal(kp.loopGain, 0.999, 'Karplus loop uses loopGain, not ADSR decay');
  const bw = Engines.createVoice({ engine: 'bowed', params: Engines.normalizeParams('bowed', { decayAmt: 0.998, decay: 0.02, vibrato: 0 }), freq: 220, sampleRate: 48000 });
  assert.equal(bw.decayAmt, 0.998, 'Bowed loop uses decayAmt, not ADSR decay');
  const wd = Engines.createVoice({ engine: 'wind', params: Engines.normalizeParams('wind', { decayAmt: 0.997, decay: 0.02 }), freq: 220, sampleRate: 48000 });
  assert.equal(wd.decayAmt, 0.997, 'Wind loop uses decayAmt, not ADSR decay');
  const slow = renderVoice('karplus', { loopGain: 0.9995, damping: 0.999, maxTime: 2 }, 220, 57, 0.7);
  const fast = renderVoice('karplus', { loopGain: 0.996, damping: 0.996, maxTime: 2 }, 220, 57, 0.7);
  assert.ok(rms(slow, 20000, 30000) > rms(fast, 20000, 30000) * 2, 'higher loopGain sustains longer');
  const sub = Engines.createVoice({ engine: 'subtractive', params: Engines.normalizeParams('subtractive', { waveform: 'saw', cutoff: 800, filterEnv: 2, attack: 0.05 }), freq: 220, sampleRate: 48000 });
  const block = new Float32Array(128 * 2);
  sub.renderBlock(block, 128, 2);
  assert.ok(sub.currentEnv > 0 && sub.currentEnv < 0.1, 'subtractive filter reads the shared per-sample envelope');
});

test('all presets are loudness-calibrated without clipping at C4', () => {
  for (const inst of [...Engines.GM_INSTRUMENTS, ...Engines.CHINESE_INSTRUMENTS]) {
    const out = renderVoice(inst.engine, inst.params, 261.6256, inst.engine === 'drum' ? 36 : 60, 1);
    let peak = 0;
    for (const v of out) peak = Math.max(peak, Math.abs(v));
    assert.ok(peak <= 0.97, inst.name + ' calibrated peak too high: ' + peak.toFixed(3));
    if (inst.engine !== 'drum') {
      const level = rms(out);
      assert.ok(level >= 0.045 && level <= 0.22, inst.name + ' calibrated RMS out of range: ' + level.toFixed(3));
    }
  }
});

test('notes play attached recorded/uploaded clips and keep clipId in .tmsong', () => {
  const song = Core.defaultSong();
  song.loop.endBeat = 1;
  song.tracks = [song.tracks[0]];
  song.tracks[0].presetId = 'gm-1';
  song.tracks[0].notes = [{ id: 'n1', pitch: 60, start: 0, duration: 0.5, velocity: 0.8, clipId: 'clip-1' }];
  song.clips = [{ id: 'clip-1', name: 'Voice', startBeat: 8, offsetSec: 0, durationSec: 0.25, gain: 1, fadeIn: 0, fadeOut: 0, pan: 0, denoise: false, sampleRate: 48000, channels: 1 }];
  const clipSamples = new Map([['clip-1', makeSine(0.25, 330, 48000, 0.5)]]);
  const rendered = Core.renderSong(song, { preparedClips: clipSamples });
  assert.equal(rendered.noteCount, 1);
  assert.ok(rendered.peak > 0.02);
  assert.ok(rendered.frames < 96000, 'attached clip is not also mixed at its standalone startBeat: ' + rendered.frames);
  const serialized = Core.serializeSong(song);
  assert.equal(serialized.tracks[0].notes[0].clipId, 'clip-1');
  assert.equal(Core.normalizeSong(serialized).tracks[0].notes[0].clipId, 'clip-1');
});

test('note clip trim front/back and fade in/out shape playback and persist', () => {
  const makeSong = (note) => {
    const song = Core.defaultSong();
    song.loop.endBeat = 1;
    song.tracks = [song.tracks[0]];
    song.tracks[0].presetId = 'gm-1';
    song.tracks[0].volume = 1; song.tracks[0].pan = 0; song.tracks[0].reverb = 0; song.tracks[0].delay = 0;
    song.tracks[0].notes = [Object.assign({ id: 'n1', pitch: 60, start: 0, duration: 0.5, velocity: 1, clipId: 'clip-1' }, note)];
    song.clips = [{ id: 'clip-1', name: 'Voice', startBeat: 8, offsetSec: 0, durationSec: 0.4, gain: 1, fadeIn: 0, fadeOut: 0, pan: 0, denoise: false, sampleRate: 48000, channels: 1 }];
    return song;
  };
  const clipSamples = new Map([['clip-1', makeSine(0.4, 330, 48000, 0.5)]]);
  const trimmed = Core.renderSong(makeSong({ clipTrimStart: 0.1, clipTrimEnd: 0.1, clipFadeIn: 0.05, clipFadeOut: 0.05 }), { preparedClips: clipSamples });
  const monoRms = (rendered, sec0, sec1) => {
    const a = Math.floor(sec0 * 48000), b = Math.min(rendered.frames, Math.floor(sec1 * 48000));
    let sum = 0;
    for (let i = a; i < b; i++) { const v = rendered.samples[i * 2]; sum += v * v; }
    return Math.sqrt(sum / Math.max(1, b - a));
  };
  assert.ok(monoRms(trimmed, 0.0, 0.012) < monoRms(trimmed, 0.10, 0.15) * 0.35, 'fade in ramps up softly');
  assert.ok(monoRms(trimmed, 0.19, 0.20) < monoRms(trimmed, 0.10, 0.15) * 0.35, 'fade out ramps down softly');
  const afterEnd = monoRms(trimmed, 0.26, 0.35);
  assert.ok(afterEnd < 1e-4, 'trimmed note ends after remaining length: ' + afterEnd);
  const full = Core.renderSong(makeSong({ clipTrimStart: 0, clipTrimEnd: 0, clipFadeIn: 0, clipFadeOut: 0 }), { preparedClips: clipSamples });
  assert.ok(monoRms(full, 0.30, 0.35) > 0.05, 'untrimmed clip still plays late section');
  const json = JSON.stringify(Core.serializeSong(makeSong({ clipTrimStart: 0.1, clipTrimEnd: 0.05, clipFadeIn: 0.03, clipFadeOut: 0.04 })));
  const back = Core.normalizeSong(JSON.parse(json)).tracks[0].notes[0];
  assert.equal(back.clipTrimStart, 0.1);
  assert.equal(back.clipTrimEnd, 0.05);
  assert.equal(back.clipFadeIn, 0.03);
  assert.equal(back.clipFadeOut, 0.04);
});

test('song render is deterministic, mixes tracks/clips, respects mute/solo and never clips', () => {
  const song = Core.defaultSong();
  song.name = 'Test Song';
  song.tempo = 120;
  song.loop.endBeat = 4;
  song.tracks = [song.tracks[0], song.tracks[2]];
  song.tracks[0].presetId = 'gm-1';
  song.tracks[0].reverb = 0.2; song.tracks[0].delay = 0.1;
  song.tracks[0].notes = [
    { id: 'a', pitch: 60, start: 0, duration: 0.5, velocity: 0.9 },
    { id: 'b', pitch: 64, start: 0.5, duration: 0.5, velocity: 0.8 },
    { id: 'c', pitch: 67, start: 1, duration: 1, velocity: 0.8 },
  ];
  song.tracks[1].presetId = 'gm-119';
  song.tracks[1].notes = [{ id: 'd', pitch: 36, start: 0, duration: 0.25, velocity: 1 }, { id: 'e', pitch: 38, start: 1, duration: 0.25, velocity: 0.9 }];
  const clip = { id: 'clip-1', name: 'Test Clip', startBeat: 2, offsetSec: 0, durationSec: 0.25, gain: 0.5, fadeIn: 0.02, fadeOut: 0.02, pan: 0, denoise: false, sampleRate: 48000, channels: 1 };
  song.clips = [clip];
  const clipSamples = new Map([['clip-1', makeSine(0.5, 880, 48000, 0.7)]]);
  const r1 = Core.renderSong(song, { preparedClips: clipSamples });
  const r2 = Core.renderSong(song, { preparedClips: clipSamples });
  assert.equal(r1.frames, r2.frames);
  assert.ok(r1.samples.every((v, i) => v === r2.samples[i]), 'render must be deterministic');
  assert.ok(r1.samples.every(Number.isFinite));
  assert.ok(r1.peak <= 0.981, 'peak ' + r1.peak);
  assert.ok(r1.peak > 0.05);
  assert.equal(r1.noteCount, 5);
  assert.ok(r1.frames >= Math.floor(2 * 60 / 120 * 48000));
  const exp = Core.exportSongWav(song, { preparedClips: clipSamples });
  const dec = Core.decodeWav(exp.wav);
  assert.equal(dec.sampleRate, 48000); assert.equal(dec.channels, 2); assert.equal(dec.frames, r1.frames);
  const monoExp = Core.exportSongWav(song, { preparedClips: clipSamples, mono: true });
  assert.equal(Core.decodeWav(monoExp.wav).channels, 1);
  // mute everything except one track / solo
  const beforePeak = Math.max(...Array.from(r1.samples.subarray(0, 48000), Math.abs));
  const mutedSong = Core.normalizeSong(JSON.parse(JSON.stringify(Core.serializeSong(song))));
  mutedSong.clips = [];
  for (const t of mutedSong.tracks) t.mute = true;
  const rr = Core.renderSong(mutedSong, { preparedClips: clipSamples });
  assert.ok(rr.peak < 1e-6, 'muting all tracks should be silent');
  assert.ok(rr.peak < beforePeak, 'muting tracks should reduce level');
  const soloSong = Core.normalizeSong(JSON.parse(JSON.stringify(Core.serializeSong(song))));
  soloSong.clips = [];
  for (const t of soloSong.tracks) { t.mute = false; t.solo = false; }
  soloSong.tracks[0].solo = true;
  const soloOut = Core.renderSong(soloSong, { preparedClips: clipSamples });
  const mutedOut = Core.renderSong(mutedSong, { preparedClips: clipSamples });
  assert.ok(soloOut.peak > 0.05, 'solo track should sound');
  assert.ok(soloOut.peak > mutedOut.peak + 0.05, 'solo should isolate the selected track');
});

test('.tmsong serialization round-trips and validates fields', () => {
  const song = Core.defaultSong();
  song.name = 'Roundtrip';
  song.customPresets['custom:warm'] = { name: 'Warm', baseId: 'gm-1', engine: 'karplus', params: { brightness: 0.2 } };
  song.tracks[0].presetId = 'custom:warm';
  song.tracks[0].notes.push({ id: 'n1', pitch: 60, start: 1, duration: 2, velocity: 0.7 });
  song.clips.push({ id: 'c1', name: 'Clip', startBeat: 0, offsetSec: 0.1, durationSec: 0.5, gain: 1, fadeIn: 0, fadeOut: 0, pan: 0, denoise: true, sampleRate: 48000, channels: 1, path: 'sound/clips/c1.wav' });
  const json = JSON.stringify(Core.serializeSong(song));
  const back = Core.normalizeSong(JSON.parse(json));
  assert.equal(back.name, 'Roundtrip');
  assert.equal(back.tracks[0].presetId, 'custom:warm');
  assert.equal(back.tracks[0].notes[0].pitch, 60);
  assert.equal(back.clips[0].denoise, true);
  assert.equal(back.clips[0].path, 'sound/clips/c1.wav');
  const resolved = Core.resolveInstrument(back, back.tracks[0]);
  assert.equal(resolved.engine, 'karplus');
  assert.equal(resolved.params.brightness, 0.2);
  const defaults = Core.normalizeSong({});
  assert.equal(defaults.tracks.length, 3);
  assert.equal(defaults.loop.enabled, false);
});

test('VoiceDenoiser integration reports 2048-sample latency and denoises without changing clip length', () => {
  const probe = new VoiceDenoiser();
  assert.equal(probe.latencySamples, 2048);
  probe.destroy();
  // White noise burst gives the denoiser something measurable to attenuate.
  const samples = new Float32Array(48000);
  let seed = 123;
  for (let i = 0; i < samples.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    samples[i] = ((seed / 4294967296) * 2 - 1) * 0.3;
  }
  const out = Core.denoiseClip(samples, 1, 48000, VoiceDenoiser);
  assert.equal(out.length, samples.length);
  assert.ok(out.every(Number.isFinite));
  assert.ok(rms(out) < rms(samples) * 0.5, 'noise should be attenuated');
  // Impulse aligns after the 2048-sample latency compensation.
  const impulse = new Float32Array(12000);
  for (let i = 4000; i < 4400; i++) impulse[i] = 0.5;
  const den = Core.denoiseClip(impulse, 1, 48000, VoiceDenoiser);
  const energyBefore = rms(den, 3000, 3900);
  const energyAt = rms(den, 3900, 4500);
  assert.equal(den.length, impulse.length);
  assert.ok(energyAt >= energyBefore);
  assert.throws(() => Core.denoiseClip(samples, 1, 44100, VoiceDenoiser), /48000/);
});

console.log(`\nAll ${passed} Sound Tool core tests passed`);
