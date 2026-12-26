// SPDX-License-Identifier: GPL-3.0-or-later
// Ported from TMS-Linux tests/stream/voice-denoiser.test.js (commit d50c383)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { VoiceDenoiser, Spectrum } from '../tool/sound/voice-denoiser.js';

function noise(total, wind = false) {
  let seed = 42;
  let low = 0;
  const data = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    seed = (1664525 * seed + 1013904223) >>> 0;
    const white = (seed / 4294967296) * 2 - 1;
    low += 0.02 * (white - low);
    data[i] = wind ? (low * 3 + white * 0.025) * (0.6 + 0.4 * Math.sin(i / 4800)) : white * 0.3;
  }
  return data;
}
function power(data) { return data.reduce((sum, x) => sum + x * x, 0); }
function processInBlocks(dsp, data, size = 128) {
  const out = new Float32Array(data);
  for (let i = 0; i < out.length; i += size) dsp.process(out.subarray(i, i + size));
  return out;
}
function fliteSpeech(text) {
  const generated = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `flite=text=${text}:voice=slt`, '-ar', '48000', '-ac', '1', '-f', 's16le', 'pipe:1'], { maxBuffer: 8 * 1024 * 1024 });
  if (generated.status !== 0 || !generated.stdout?.length) return null;
  return Float32Array.from({ length: generated.stdout.length / 2 }, (_, i) => generated.stdout.readInt16LE(i * 2) / 32768);
}

test('TMS spectral transform reconstructs real and imaginary samples', () => {
  const fft = new Spectrum();
  const real = Float64Array.from(noise(1024));
  const imaginary = Float64Array.from(noise(1024, true));
  const originalReal = real.slice(), originalImaginary = imaginary.slice();
  fft.transform(real, imaginary);
  fft.transform(real, imaginary, true);
  for (let i = 0; i < real.length; i += 1) {
    assert.ok(Math.abs(real[i] - originalReal[i]) < 1e-12);
    assert.ok(Math.abs(imaginary[i] - originalImaginary[i]) < 1e-12);
  }
});

test('TMS DSP produces identical results for worklet, fallback and irregular block lengths', () => {
  const input = noise(48000, true);
  const a = new VoiceDenoiser(), b = new VoiceDenoiser(), c = new VoiceDenoiser();
  try {
    assert.deepEqual(processInBlocks(a, input, 128), processInBlocks(b, input, 1024));
    const reference = new VoiceDenoiser();
    assert.deepEqual(processInBlocks(c, input, 173), processInBlocks(reference, input, 256));
    reference.destroy();
  } finally { a.destroy(); b.destroy(); c.destroy(); }
});

test('non-finite input cannot contaminate later audio', () => {
  const dsp = new VoiceDenoiser();
  try {
    const input = new Float32Array(48000);
    input[10] = NaN; input[130] = Infinity; input[256] = -Infinity;
    assert.ok(processInBlocks(dsp, input).every(Number.isFinite));
  } finally { dsp.destroy(); }
});

test('TMS DSP handles silence, rejects wrong sample rates and frees state', () => {
  assert.throws(() => new VoiceDenoiser(44100), /48000/);
  const dsp = new VoiceDenoiser();
  const out = processInBlocks(dsp, new Float32Array(48000));
  assert.equal(power(out), 0);
  assert.equal(dsp.open, false);
  dsp.destroy();
  dsp.destroy();
  assert.throws(() => dsp.process(new Float32Array(480)), /closed/);
});

for (const wind of [false, true]) {
  test(`TMS DSP suppresses ${wind ? 'gusting microphone wind' : 'loud broadband noise'} without a dry leak`, () => {
    const dsp = new VoiceDenoiser();
    try {
      const input = noise(48000 * 4, wind);
      const output = processInBlocks(dsp, input);
      assert.ok(output.every(Number.isFinite));
      const reductionDb = 10 * Math.log10(Math.max(power(output), 1e-20) / power(input));
      assert.ok(reductionDb < -25, `expected >25 dB attenuation, got ${reductionDb.toFixed(1)} dB`);
    } finally { dsp.destroy(); }
  });
}

test('latencySamples is 2048 for Sound Tool compensation', () => {
  const dsp = new VoiceDenoiser();
  try { assert.equal(dsp.latencySamples, 2048); } finally { dsp.destroy(); }
});

test('sustained speech is not learned into the background noise profile', () => {
  const dsp = new VoiceDenoiser();
  const voice = Float32Array.from({ length: 48000 }, (_, i) => 0.12 * Math.sin(2 * Math.PI * 190 * i / 48000) + 0.06 * Math.sin(2 * Math.PI * 380 * i / 48000) + 0.03 * Math.sin(2 * Math.PI * 760 * i / 48000));
  try {
    const first = processInBlocks(dsp, voice);
    assert.equal(dsp.open, true);
    let last;
    for (let second = 0; second < 15; second++) last = processInBlocks(dsp, voice);
    const ratio = power(last.subarray(4096)) / power(first.subarray(4096));
    assert.ok(ratio > 0.97 && ratio < 1.03, `sustained speech energy ratio ${ratio}`);
  } finally { dsp.destroy(); }
});

test('unvoiced consonant tails remain audible after a voiced syllable', () => {
  const rate = 48000, input = new Float32Array(rate * 2), start = 24000, vowelEnd = 48000, consonantEnd = 57600;
  for (let i = start; i < vowelEnd; i++) input[i] = 0.16 * Math.sin(2 * Math.PI * 180 * i / rate) + 0.07 * Math.sin(2 * Math.PI * 360 * i / rate) + 0.04 * Math.sin(2 * Math.PI * 720 * i / rate);
  const frequencies = [2137, 2701, 3217, 3691, 4139, 4637, 5101, 5701, 6211, 6791, 7307, 8101];
  for (let i = vowelEnd; i < consonantEnd; i++) for (const f of frequencies) input[i] += 0.012 * Math.sin(2 * Math.PI * f * i / rate);
  const dsp = new VoiceDenoiser();
  try {
    const padded = new Float32Array(input.length + dsp.latencySamples); padded.set(input);
    const output = processInBlocks(dsp, padded).subarray(dsp.latencySamples);
    const first = power(output.subarray(vowelEnd + 1200, vowelEnd + 3600));
    const last = power(output.subarray(consonantEnd - 2400, consonantEnd));
    assert.ok(first > 0.05, 'unvoiced speech must remain audible');
    assert.ok(last / first > 0.6, `consonant tail retention ${last / first}`);
    assert.equal(dsp.open, false, 'consonants cannot hold the gate open indefinitely');
  } finally { dsp.destroy(); }
});

test('brief cough-like and low rumbling bursts do not open an idle microphone', () => {
  const input = new Float32Array(96000), burst = noise(4800);
  for (let i = 0; i < burst.length; i++) input[12000 + i] = burst[i] * Math.exp(-i / 1500);
  for (let i = 0; i < 9600; i++) input[48000 + i] = 0.35 * Math.exp(-i / 2000) * (Math.sin(2 * Math.PI * 58 * i / 48000) + 0.15 * Math.sin(2 * Math.PI * 116 * i / 48000));
  const dsp = new VoiceDenoiser();
  try { const output = processInBlocks(dsp, input); assert.ok(power(output) < 1e-8, 'non-speech bursts should stay muted'); }
  finally { dsp.destroy(); }
});

test('speech mixed with wind is preserved while the wind tone is suppressed', (t) => {
  const speech = fliteSpeech('Please test the microphone with noise and clear speech.');
  if (!speech) { t.skip('ffmpeg flite speech generator unavailable'); return; }
  const mixed = Float32Array.from(speech, (x, i) => x + 0.3 * Math.sin(2 * Math.PI * 65 * i / 48000));
  const a = new VoiceDenoiser(), b = new VoiceDenoiser();
  try {
    const clean = processInBlocks(a, speech), result = processInBlocks(b, mixed);
    let correlation = 0, sine = 0, cosine = 0;
    for (let i = 1024; i < result.length; i += 1) {
      correlation += clean[i] * result[i];
      const phase = 2 * Math.PI * 65 * (i - 1024) / 48000;
      sine += result[i] * Math.sin(phase); cosine += result[i] * Math.cos(phase);
    }
    correlation /= Math.sqrt(power(clean) * power(result));
    const windAmplitude = 2 * Math.hypot(sine, cosine) / (result.length - 1024);
    assert.ok(correlation > 0.9, `voice similarity ${correlation}`);
    assert.ok(power(result) > power(clean) * 0.6, 'speech must remain audible');
    assert.ok(windAmplitude < 0.03, `65 Hz wind amplitude ${windAmplitude}`);
  } finally { a.destroy(); b.destroy(); }
});
