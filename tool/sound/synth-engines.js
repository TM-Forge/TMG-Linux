// SPDX-License-Identifier: GPL-3.0-or-later
// Owner: Time And Time Studio
// Sound Tool synth engines (shared by AudioWorklet playback and offline export).
// Every instrument is computed from code: no SoundFont or external samples.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TmgSynthEngines = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SAMPLE_RATE = 48000;
  const TAU = Math.PI * 2;
  // ISO 16:1975 concert pitch: A4 = 440 Hz, 12-tone equal temperament.
  const TUNING_REFERENCE = { standard: 'ISO 16:1975', a4Hz: 440, temperament: '12-TET' };

  function midiToFreq(midi) { return TUNING_REFERENCE.a4Hz * Math.pow(2, (midi - 69) / 12); }

  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  function num(v, d) { return typeof v === 'number' && Number.isFinite(v) ? v : d; }
  function lerp(a, b, t) { return a + (b - a) * t; }

  function xorshift(seed) {
    let s = (seed >>> 0) || 1;
    return function () {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5; s >>>= 0;
      return (s / 4294967296) * 2 - 1;
    };
  }

  function biquadLowpass(sr, cutoff, q) {
    const w0 = TAU * clamp(cutoff, 20, sr * 0.45) / sr;
    const alpha = Math.sin(w0) / (2 * Math.max(0.1, q));
    const cos = Math.cos(w0);
    const b0 = (1 - cos) / 2, b1 = 1 - cos, b2 = (1 - cos) / 2;
    const a0 = 1 + alpha, a1 = -2 * cos, a2 = 1 - alpha;
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0, z1: 0, z2: 0 };
  }
  function bqProcess(f, x) {
    const y = f.b0 * x + f.z1;
    f.z1 = f.b1 * x - f.a1 * y + f.z2;
    f.z2 = f.b2 * x - f.a2 * y;
    return y;
  }
  function biquadBandpass(sr, cutoff, q) {
    const w0 = TAU * clamp(cutoff, 20, sr * 0.45) / sr;
    const alpha = Math.sin(w0) / (2 * Math.max(0.1, q));
    const cos = Math.cos(w0);
    const b0 = alpha, b1 = 0, b2 = -alpha;
    const a0 = 1 + alpha, a1 = -2 * cos, a2 = 1 - alpha;
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0, z1: 0, z2: 0 };
  }

  // Read a ring buffer |delaySamples| back from the current write slot.
  // buf[pos] holds the sample written one full buffer length ago; stepping
  // forward in the ring moves toward newer samples, so the read interpolates
  // between the two slots that bracket the requested delay.
  function readDelayLine(buf, pos, delaySamples) {
    const n = buf.length;
    const a = n - delaySamples;
    if (!(a > 0)) return buf[pos];
    const whole = Math.floor(a);
    const frac = a - whole;
    const i0 = (pos + whole) % n;
    const i1 = (i0 + 1) % n;
    return buf[i0] * (1 - frac) + buf[i1] * frac;
  }

  // Phase delay (in samples) of a biquad at |freq|, used to compensate for
  // the loop filter so the total round trip is exactly sr / freq samples.
  function biquadPhaseDelay(filter, freq, sr) {
    const w = TAU * freq / sr;
    const c1 = Math.cos(-w), s1 = Math.sin(-w);
    const c2 = Math.cos(-2 * w), s2 = Math.sin(-2 * w);
    const nr = filter.b0 + filter.b1 * c1 + filter.b2 * c2;
    const ni = filter.b1 * s1 + filter.b2 * s2;
    const dr = 1 + filter.a1 * c1 + filter.a2 * c2;
    const di = filter.a1 * s1 + filter.a2 * s2;
    const hr = nr * dr + ni * di;
    const hi = ni * dr - nr * di;
    let phase = Math.atan2(hi, hr);
    if (phase > 0) phase -= TAU;
    const delay = -phase / w;
    return Number.isFinite(delay) && delay > 0 ? delay : 0;
  }

  function tunedDelay(freq, sr, filter, extraDelay, headroom) {
    const target = sr / freq;
    const filterDelay = filter ? Math.min(target * 0.45, biquadPhaseDelay(filter, freq, sr)) : 0;
    const wanted = Math.max(2, target - (extraDelay || 0) - filterDelay);
    const n = Math.max(4, Math.ceil(wanted + (headroom || 0)) + 2);
    return { n, wanted, target };
  }

  // ------------------------------ base voice ------------------------------
  class BaseVoice {
    constructor(spec) {
      this.sr = spec.sampleRate || SAMPLE_RATE;
      this.freq = Math.max(20, num(spec.freq, 440));
      this.velocity = clamp(num(spec.velocity, 0.8), 0, 1);
      this.params = spec.params || {};
      this.id = spec.id || 0;
      this.time = 0;
      this.phase = 0;
      this.released = false;
      this.releaseTime = 0;
      this.done = false;
      this.attack = Math.max(0.001, num(this.params.attack, 0.005));
      this.decay = Math.max(0.001, num(this.params.decay, 0.12));
      this.sustain = clamp(num(this.params.sustain, 0.7), 0, 1);
      this.release = Math.max(0.005, num(this.params.release, 0.25));
      this.env = 0;
      this.stage = 0; // 0 attack, 1 decay, 2 sustain, 3 release
      this.gain = num(this.params.gain, 1) * this.velocity;
    }
    noteOff() {
      if (!this.released) {
        this.released = true;
        this.releaseTime = this.time;
      }
    }
    envelope() {
      const sr = this.sr;
      if (this.released) {
        const relElapsed = this.time - this.releaseTime;
        const startLevel = this.releaseStartLevel === undefined ? this.env : this.releaseStartLevel;
        if (this.releaseStartLevel === undefined) this.releaseStartLevel = startLevel;
        const k = clamp(relElapsed / this.release, 0, 1);
        this.env = startLevel * (1 - k) * (1 - k);
        if (k >= 1) { this.env = 0; this.done = true; }
        return this.env;
      }
      if (this.stage === 0) {
        this.env += 1 / (this.attack * sr);
        if (this.env >= 1) { this.env = 1; this.stage = 1; }
      } else if (this.stage === 1) {
        const rate = (1 - this.sustain) / (this.decay * sr);
        this.env -= rate;
        if (this.env <= this.sustain) { this.env = this.sustain; this.stage = 2; }
      } else {
        this.env = this.sustain;
      }
      return this.env;
    }
    renderBlock(out, frames, channels) {
      channels = channels || 2;
      for (let i = 0; i < frames && !this.done; i++) {
        const env = this.envelope();
        this.currentEnv = env;
        let s = this.renderSample() * env * this.gain;
        if (!Number.isFinite(s)) s = 0;
        s = clamp(s, -1.2, 1.2);
        const frame = i * channels;
        out[frame] += s;
        if (channels > 1) out[frame + 1] += s;
        this.time++;
      }
      return this.done;
    }
    renderSample() { return 0; }
  }

  // ---------------------------- Karplus-Strong ----------------------------
  class KarplusVoice extends BaseVoice {
    constructor(spec) {
      super(spec);
      const p = this.params;
      const sr = this.sr;
      // The averaging lowpass in the feedback path adds half a sample of
      // delay, so tune the loop to sr / freq - 0.5 with a fractional read.
      const tune = tunedDelay(this.freq, sr, null, 0.5, 0);
      const n = tune.n;
      this.delaySamples = tune.wanted;
      this.lastDelayed = 0;
      this.buf = new Float32Array(n);
      this.pos = 0;
      const rnd = xorshift(Math.floor(this.freq * 1000) + (spec.id || 1) * 7919);
      const bright = clamp(num(p.brightness, 0.5), 0, 1);
      let last = 0;
      const raw = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const w = rnd();
        last = last + (w - last) * (1 - bright);
        raw[i] = last;
      }
      // Pick plucking the string at pluckPos creates the classic comb notch
      // at that fraction of the string; a small mix keeps the tone natural.
      const pluckPos = clamp(num(p.pluckPos, 0.25), 0.05, 0.95);
      const pick = Math.max(1, Math.round(n * pluckPos));
      for (let i = 0; i < n; i++) {
        this.buf[i] = raw[i] - 0.65 * raw[(i + pick) % n];
      }
      this.damping = clamp(num(p.damping, 0.996), 0.9, 0.9999);
      this.loopGain = clamp(num(p.loopGain, 0.997), 0.9, 0.99999);
      this.pluckPos = pluckPos;
      this.lastOut = 0;
      this.stretch = num(p.stretch, 0);
      this.maxTime = num(p.maxTime, 8) * sr;
      if (this.stretch > 0) this.buf2 = new Float32Array(n);
    }
    renderSample() {
      const n = this.buf.length;
      const cur = readDelayLine(this.buf, this.pos, this.delaySamples);
      const older = this.lastDelayed;
      this.lastDelayed = cur;
      let filtered = this.damping * (0.5 * cur + 0.5 * older);
      if (this.params.pianoBody) {
        const bp = (this.time % 4800) / 4800;
        filtered *= 1 - 0.12 * Math.exp(-bp * 18);
      }
      this.buf[this.pos] = filtered * this.loopGain;
      this.pos = (this.pos + 1) % n;
      let out = cur;
      if (this.params.brilliance) out += cur * cur * this.params.brilliance;
      this.lastOut = out;
      if (this.time > this.maxTime) this.done = true;
      return out;
    }
  }

  // ------------------------- waveguide bowed string ------------------------
  class BowedVoice extends BaseVoice {
    constructor(spec) {
      super(spec);
      const p = this.params;
      this.loopFilter = biquadLowpass(this.sr, num(p.brightness, 0.5) * 6000 + 600, 0.9);
      this.bodyFilter = biquadLowpass(this.sr, num(p.body, 800), 0.7);
      this.vibrato = num(p.vibrato, 0) * 0.006;
      const target = this.sr / this.freq;
      const tune = tunedDelay(this.freq, this.sr, this.loopFilter, 0, Math.abs(this.vibrato) * target);
      this.delaySamples = tune.wanted;
      this.delay = new Float32Array(tune.n);
      this.pos = 0;
      this.bow = clamp(num(p.bow, 0.45), 0, 1);
      this.noise = xorshift(Math.floor(this.freq * 131) + 17);
      this.decayAmt = clamp(num(p.decayAmt, 0.992), 0.85, 0.9999);
      this.period = target;
      this.slipPhase = 0;
    }
    renderSample() {
      const t = this.time / this.sr;
      const vibratoSamples = this.vibrato ? Math.sin(TAU * 5.4 * t) * this.vibrato * this.period : 0;
      const cur = readDelayLine(this.delay, this.pos, this.delaySamples + vibratoSamples);
      const next = bqProcess(this.loopFilter, cur * this.decayAmt);
      // Stick-slip excitation: one short pulse per round trip, plus bow noise.
      this.slipPhase += 1;
      if (this.slipPhase >= this.period) this.slipPhase -= this.period;
      const pulse = this.slipPhase < Math.max(1, this.period * 0.06) ? this.bow * 0.7 : 0;
      const exc = pulse + this.noise() * this.bow * 0.12;
      this.delay[this.pos] = clamp(next + exc, -1.5, 1.5);
      this.pos = (this.pos + 1) % this.delay.length;
      return bqProcess(this.bodyFilter, cur) * 1.2 + exc * 0.3;
    }
  }

  // ------------------------- waveguide wind/brass --------------------------
  class WindVoice extends BaseVoice {
    constructor(spec) {
      super(spec);
      const p = this.params;
      this.filter = biquadLowpass(this.sr, num(p.brightness, 0.5) * 7000 + 800, 1.0);
      this.body = biquadBandpass(this.sr, num(p.formant, 1200), 1.2);
      const tune = tunedDelay(this.freq, this.sr, this.filter, 0, 0);
      this.delaySamples = tune.wanted;
      this.delay = new Float32Array(tune.n);
      this.pos = 0;
      this.breath = clamp(num(p.breath, 0.2), 0, 1);
      this.reed = clamp(num(p.reed, 0.15), 0, 1);
      this.decayAmt = clamp(num(p.decayAmt, 0.994), 0.85, 0.9999);
      this.noise = xorshift(Math.floor(this.freq * 73) + 41);
      this.reedPhase = 0;
      this.period = tune.target;
    }
    renderSample() {
      const cur = readDelayLine(this.delay, this.pos, this.delaySamples);
      this.reedPhase += 1;
      if (this.reedPhase >= this.period) this.reedPhase -= this.period;
      const reedPulse = this.reed > 0 && this.reedPhase < Math.max(1, this.period * 0.12) ? this.reed : 0;
      const noise = this.noise() * this.breath;
      const loop = bqProcess(this.filter, cur * this.decayAmt + noise * 0.35);
      this.delay[this.pos] = clamp(loop + reedPulse * 0.9, -1.5, 1.5);
      this.pos = (this.pos + 1) % this.delay.length;
      return bqProcess(this.body, cur) * 1.1 + reedPulse * 0.15 + noise * 0.05;
    }
  }

  // ------------------------------- Modal -----------------------------------
  class ModalVoice extends BaseVoice {
    constructor(spec) {
      super(spec);
      const p = this.params;
      this.modeCount = clamp(Math.floor(num(p.modes, 6)), 1, 16);
      this.ratios = [];
      this.amps = [];
      this.phases = [];
      this.decays = [];
      const inharm = num(p.inharmonicity, 0.01);
      const damp = Math.max(0.1, num(p.damping, 3));
      for (let i = 0; i < this.modeCount; i++) {
        const ratio = (i + 1) * (1 + inharm * i * i);
        this.ratios.push(ratio);
        this.amps.push(Math.pow(num(p.tilt, 0.75), i) / (1 + i * 0.4));
        this.phases.push((i * 0.37) % TAU);
        this.decays.push(damp * (1 + i * num(p.modeDecay, 0.45)));
      }
      this.noise = xorshift(Math.floor(this.freq * 97) + 5);
      this.attackNoise = num(p.mallet, 0);
    }
    renderSample() {
      const t = this.time / this.sr;
      let s = 0;
      for (let i = 0; i < this.modeCount; i++) {
        const f = this.freq * this.ratios[i];
        if (f > this.sr * 0.45) continue;
        const env = Math.exp(-t * this.decays[i]);
        s += Math.sin(TAU * f * t + this.phases[i]) * this.amps[i] * env;
      }
      if (this.attackNoise > 0 && t < 0.03) s += this.noise() * this.attackNoise * (1 - t / 0.03);
      if (t > num(this.params.maxTime, 6)) this.done = true;
      return s * 0.7;
    }
  }

  // --------------------------------- FM ------------------------------------
  class FMVoice extends BaseVoice {
    constructor(spec) {
      super(spec);
      const p = this.params;
      this.ratio = num(p.ratio, 2);
      this.index = num(p.index, 2.5);
      this.indexDecay = Math.max(0.01, num(p.indexDecay, 0.25));
      this.carrierPhase = 0;
      this.modPhase = 0;
      this.feedback = num(p.feedback, 0);
      this.lastMod = 0;
      this.attack = Math.max(0.001, num(p.attack, 0.002));
      this.detune = num(p.detune, 0);
    }
    renderSample() {
      const sr = this.sr;
      const base = TAU * this.freq / sr;
      const modInc = base * this.ratio * (1 + this.detune);
      this.modPhase += modInc;
      const t = this.time / sr;
      const idx = this.index * Math.exp(-t / this.indexDecay) + 0.05;
      const mod = Math.sin(this.modPhase + this.lastMod * this.feedback);
      this.lastMod = mod;
      this.carrierPhase += base;
      return Math.sin(this.carrierPhase + mod * idx) * 0.8;
    }
  }

  // ------------------------------ Additive ---------------------------------
  class AdditiveVoice extends BaseVoice {
    constructor(spec) {
      super(spec);
      const p = this.params;
      const bars = Array.isArray(p.harmonics) && p.harmonics.length
        ? p.harmonics
        : [1, 0.6, 0.35, 0.2, 0.12, 0.08, 0.04, 0.02];
      this.bars = bars.slice(0, 12).map(x => clamp(num(x, 0), 0, 1));
      this.ratios = this.bars.map((_, i) => i + 1 + num(p.detune, 0) * i);
      this.phases = this.bars.map((_, i) => i * 0.5);
      this.percussive = num(p.percussion, 0);
      this.rotate = num(p.rotate, 0);
      this.rotatePhase = 0;
    }
    renderSample() {
      const sr = this.sr;
      const t = this.time / sr;
      let s = 0;
      this.rotatePhase += TAU * this.rotate / sr;
      for (let i = 0; i < this.bars.length; i++) {
        const a = this.bars[i] * (this.rotate ? (0.5 + 0.5 * Math.sin(this.rotatePhase + i)) : 1);
        if (a <= 0) continue;
        s += Math.sin(TAU * this.freq * this.ratios[i] * t + this.phases[i]) * a;
      }
      if (this.percussive > 0) s *= Math.exp(-t * this.percussive);
      return s * 0.45;
    }
  }

  // ----------------------------- Subtractive -------------------------------
  class SubtractiveVoice extends BaseVoice {
    constructor(spec) {
      super(spec);
      const p = this.params;
      this.wave = p.waveform || 'saw';
      this.cutoff = num(p.cutoff, 1800);
      this.envAmount = num(p.filterEnv, 1.8);
      this.resonance = num(p.resonance, 0.7);
      this.detune = num(p.detune, 0.006);
      this.lfoRate = num(p.lfoRate, 5);
      this.lfoDepth = num(p.lfoDepth, 0);
      this.phase2 = 0;
      this.filter = biquadLowpass(this.sr, this.cutoff, this.resonance);
      this.filter2 = biquadLowpass(this.sr, this.cutoff, this.resonance);
      this.formant = p.formant || null;
      if (this.formant) {
        this.formants = this.formant.map(f => ({
          freq: f.freq, gain: f.gain, q: f.q,
          bp: biquadBandpass(this.sr, f.freq, f.q),
          bp2: biquadBandpass(this.sr, f.freq, f.q),
        }));
      }
      this.oscFilterAcc = 0;
    }
    osc(phase, wave) {
      const x = phase % TAU;
      switch (wave) {
        case 'square': return x < Math.PI ? 0.8 : -0.8;
        case 'triangle': return (2 / Math.PI) * Math.asin(Math.sin(x));
        case 'sine': return Math.sin(x);
        case 'saw':
        default: return (x / Math.PI) - 1;
      }
    }
    renderSample() {
      const sr = this.sr;
      const t = this.time / sr;
      const f = this.freq;
      this.phase += TAU * f / sr;
      if (this.phase > TAU * 1024) this.phase -= TAU * 1024;
      this.phase2 += TAU * f * (1 + this.detune) / sr;
      let s1 = this.osc(this.phase, this.wave);
      const s2 = this.osc(this.phase2, this.params.wave2 || this.wave);
      let s = (s1 + s2) * 0.5;
      if (this.formant) {
        let out = 0;
        for (const fm of this.formants) {
          out += (bqProcess(fm.bp, s) + bqProcess(fm.bp2, s)) * fm.gain;
        }
        return out * 0.9;
      }
      const env = this.currentEnv === undefined ? 0 : this.currentEnv;
      const lfo = this.lfoDepth ? Math.sin(TAU * this.lfoRate * t) * this.lfoDepth : 0;
      const cut = clamp(this.cutoff * (1 + this.envAmount * env) * (1 + lfo), 40, sr * 0.42);
      if ((this.time & 63) === 0) {
        const w0 = TAU * cut / sr, alpha = Math.sin(w0) / (2 * this.resonance), cos = Math.cos(w0);
        const a0 = 1 + alpha;
        this.filter.b0 = ((1 - cos) / 2) / a0; this.filter.b1 = (1 - cos) / a0;
        this.filter.b2 = this.filter.b0; this.filter.a1 = (-2 * cos) / a0; this.filter.a2 = (1 - alpha) / a0;
        this.filter2.b0 = this.filter.b0; this.filter2.b1 = this.filter.b1;
        this.filter2.b2 = this.filter.b2; this.filter2.a1 = this.filter.a1; this.filter2.a2 = this.filter.a2;
      }
      const y = (bqProcess(this.filter, s) + bqProcess(this.filter2, s2)) * 0.5;
      return y * 0.9;
    }
  }

  // ------------------------------- Drums -----------------------------------
  const DRUM_MAP = {
    35: 'kick', 36: 'kick', 37: 'stick', 38: 'snare', 39: 'clap', 40: 'snare',
    41: 'tomLow', 43: 'tomLow', 45: 'tomMid', 47: 'tomMid', 48: 'tomHigh', 50: 'tomHigh',
    42: 'hatClosed', 44: 'hatClosed', 46: 'hatOpen', 49: 'crash', 51: 'ride', 52: 'crash',
    54: 'tambourine', 56: 'cowbell', 53: 'rideBell', 55: 'splash', 57: 'crash', 58: 'tomMid', 59: 'ride',
    60: 'tomHigh', 61: 'tomHigh', 62: 'tomHigh', 63: 'tomHigh', 64: 'tomLow', 65: 'tomLow',
  };

  class DrumVoice extends BaseVoice {
    constructor(spec) {
      super(spec);
      this.kind = spec.params.drum || DRUM_MAP[Math.round(spec.midi || 36)] || 'kick';
      this.sr = spec.sampleRate || SAMPLE_RATE;
      this.noise = xorshift((Math.floor(this.freq * 7) + 12345) >>> 0);
      const k = this.kind;
      this.phase = 0;
      this.t = 0;
      this.pitch = num(spec.params.pitch, 0);
      if (k === 'kick') { this.dur = 0.45; this.baseFreq = 60 * Math.pow(2, this.pitch / 12); }
      else if (k === 'snare' || k === 'clap') { this.dur = k === 'clap' ? 0.25 : 0.22; }
      else if (k === 'hatClosed') this.dur = 0.09;
      else if (k === 'hatOpen') this.dur = 0.45;
      else if (k === 'crash' || k === 'splash') this.dur = k === 'splash' ? 0.9 : 1.8;
      else if (k === 'ride' || k === 'rideBell') this.dur = 1.4;
      else if (k === 'tambourine') this.dur = 0.22;
      else if (k === 'cowbell') this.dur = 0.35;
      else if (k === 'gong') this.dur = 3.5;
      else if (k === 'cha') this.dur = 0.9;
      else if (k === 'stick') this.dur = 0.08;
      else this.dur = 0.5;
      if (k.startsWith('tom')) {
        this.tomFreq = ({ tomLow: 85, tomMid: 125, tomHigh: 175 }[k] || 125) * Math.pow(2, this.pitch / 12);
      }
      this.hp = biquadLowpass(this.sr, 9000, 0.7);
      this.bp = biquadBandpass(this.sr, 1800, 1.5);
      this.bp2 = k === 'gong' ? biquadBandpass(this.sr, 520, 0.8) : null;
    }
    renderSample() {
      const t = this.t / this.sr;
      const sr = this.sr;
      const k = this.kind;
      if (t > this.dur) { this.done = true; return 0; }
      let s = 0;
      const decay = Math.exp(-t * ({ kick: 9, snare: 18, clap: 16, hatClosed: 42, hatOpen: 11, crash: 2.2, splash: 5, ride: 2.8, rideBell: 4, tambourine: 22, cowbell: 9, stick: 38, gong: 1.2, cha: 4 }[k] || 9));
      if (k === 'kick') {
        const f = this.baseFreq * (1 + 2.2 * Math.exp(-t * 38));
        this.phase += TAU * f / sr;
        s = Math.sin(this.phase) * decay * 1.0 + this.noise() * Math.exp(-t * 180) * 0.15;
      } else if (k === 'snare') {
        this.phase += TAU * 190 / sr;
        s = Math.sin(this.phase) * Math.exp(-t * 26) * 0.45 + this.noise() * decay * 0.55;
      } else if (k === 'clap') {
        const burst = (t < 0.02 ? 0.4 : 0) + (t > 0.025 && t < 0.05 ? 0.6 : 0) + (t > 0.06 ? 1 : 0);
        s = bqProcess(this.bp, this.noise()) * decay * burst * 1.2;
      } else if (k.startsWith('tom')) {
        const f = this.tomFreq * (1 + 0.8 * Math.exp(-t * 24));
        this.phase += TAU * f / sr;
        s = Math.sin(this.phase) * decay * 0.9 + this.noise() * Math.exp(-t * 90) * 0.08;
      } else if (k === 'gong') {
        const modes = [1, 1.48, 2.03, 2.71, 3.52, 4.37];
        for (let i = 0; i < modes.length; i++) {
          s += Math.sin(TAU * 115 * modes[i] * t * (1 + this.pitch * 0.02) + i) * Math.exp(-t * (1.2 + i * 0.25)) / (1 + i * 0.4);
        }
        s = bqProcess(this.bp2, s) * 1.5 + this.noise() * decay * 0.12;
      } else if (k === 'cha') {
        s = bqProcess(this.bp, this.noise()) * decay * 1.1 + this.noise() * decay * 0.25;
      } else if (k === 'cowbell') {
        s = (Math.sign(Math.sin(TAU * 540 * t)) + Math.sign(Math.sin(TAU * 800 * t))) * decay * 0.22;
      } else if (k === 'stick') {
        s = bqProcess(this.bp, this.noise()) * decay * 1.3 + Math.sin(TAU * 1800 * t) * decay * 0.2;
      } else {
        // hats / cymbals / ride / tambourine: filtered noise + metallic partials
        const n = this.noise();
        const hp = n - bqProcess(this.hp, n);
        const metal = Math.sin(TAU * 5600 * t) * 0.15 + Math.sin(TAU * 7400 * t + 1.2) * 0.1;
        const tone = (k === 'ride' || k === 'rideBell' || k === 'tambourine') ? metal : 0;
        s = (hp * 0.7 + tone) * decay * (k === 'hatClosed' || k === 'hatOpen' ? 0.55 : 0.65);
      }
      this.t++;
      return s;
    }
  }

  // --------------------------- Instrument tables ---------------------------
  const ENGINE_DEFAULTS = {
    karplus: { attack: 0.002, decay: 0.18, sustain: 0.45, release: 0.25, gain: 0.9, brightness: 0.55, damping: 0.997, loopGain: 0.997, pluckPos: 0.25, maxTime: 7 },
    bowed: { attack: 0.06, decay: 0.15, sustain: 0.8, release: 0.22, gain: 0.75, brightness: 0.5, body: 850, bow: 0.5, decayAmt: 0.992, vibrato: 0.5 },
    wind: { attack: 0.04, decay: 0.12, sustain: 0.82, release: 0.18, gain: 0.7, brightness: 0.5, formant: 1200, breath: 0.22, reed: 0.14, decayAmt: 0.994 },
    modal: { attack: 0.001, decay: 0.2, sustain: 0.25, release: 0.35, gain: 0.8, modes: 6, inharmonicity: 0.012, damping: 3.2, modeDecay: 0.5, tilt: 0.72, mallet: 0.08, maxTime: 6 },
    fm: { attack: 0.002, decay: 0.18, sustain: 0.55, release: 0.2, gain: 0.75, ratio: 2, index: 2.5, indexDecay: 0.3, feedback: 0.05 },
    additive: { attack: 0.015, decay: 0.08, sustain: 0.85, release: 0.15, gain: 0.6, harmonics: [1, 0.65, 0.4, 0.28, 0.2, 0.14, 0.1, 0.07], percussion: 0, rotate: 0 },
    subtractive: { attack: 0.01, decay: 0.15, sustain: 0.75, release: 0.25, gain: 0.65, waveform: 'saw', cutoff: 1800, filterEnv: 1.8, resonance: 0.8, detune: 0.006, lfoRate: 5, lfoDepth: 0 },
    drum: { attack: 0.001, decay: 0.05, sustain: 0.2, release: 0.08, gain: 0.9, pitch: 0 },
  };

  const GM_NAMES = [
    'Acoustic Grand Piano', 'Bright Acoustic Piano', 'Electric Grand Piano', 'Honky-tonk Piano',
    'Electric Piano 1', 'Electric Piano 2', 'Harpsichord', 'Clavinet',
    'Celesta', 'Glockenspiel', 'Music Box', 'Vibraphone', 'Marimba', 'Xylophone', 'Tubular Bells', 'Dulcimer',
    'Drawbar Organ', 'Percussive Organ', 'Rock Organ', 'Church Organ', 'Reed Organ', 'Accordion', 'Harmonica', 'Tango Accordion',
    'Acoustic Guitar (nylon)', 'Acoustic Guitar (steel)', 'Electric Guitar (jazz)', 'Electric Guitar (clean)',
    'Electric Guitar (muted)', 'Overdriven Guitar', 'Distortion Guitar', 'Guitar Harmonics',
    'Acoustic Bass', 'Electric Bass (finger)', 'Electric Bass (pick)', 'Fretless Bass',
    'Slap Bass 1', 'Slap Bass 2', 'Synth Bass 1', 'Synth Bass 2',
    'Violin', 'Viola', 'Cello', 'Contrabass', 'Tremolo Strings', 'Pizzicato Strings', 'Orchestral Harp', 'Timpani',
    'String Ensemble 1', 'String Ensemble 2', 'Synth Strings 1', 'Synth Strings 2',
    'Choir Aahs', 'Voice Oohs', 'Synth Voice', 'Orchestra Hit',
    'Trumpet', 'Trombone', 'Tuba', 'Muted Trumpet', 'French Horn', 'Brass Section', 'Synth Brass 1', 'Synth Brass 2',
    'Soprano Sax', 'Alto Sax', 'Tenor Sax', 'Baritone Sax', 'Oboe', 'English Horn', 'Bassoon', 'Clarinet',
    'Piccolo', 'Flute', 'Recorder', 'Pan Flute', 'Blown Bottle', 'Shakuhachi', 'Whistle', 'Ocarina',
    'Lead 1 (square)', 'Lead 2 (sawtooth)', 'Lead 3 (calliope)', 'Lead 4 (chiff)', 'Lead 5 (charang)',
    'Lead 6 (voice)', 'Lead 7 (fifths)', 'Lead 8 (bass + lead)',
    'Pad 1 (new age)', 'Pad 2 (warm)', 'Pad 3 (polysynth)', 'Pad 4 (choir)', 'Pad 5 (bowed)', 'Pad 6 (metallic)',
    'Pad 7 (halo)', 'Pad 8 (sweep)',
    'FX 1 (rain)', 'FX 2 (soundtrack)', 'FX 3 (crystal)', 'FX 4 (atmosphere)', 'FX 5 (brightness)',
    'FX 6 (goblins)', 'FX 7 (echoes)', 'FX 8 (sci-fi)',
    'Sitar', 'Banjo', 'Shamisen', 'Koto', 'Kalimba', 'Bagpipe', 'Fiddle', 'Shanai',
    'Tinkle Bell', 'Agogo', 'Steel Drums', 'Woodblock', 'Taiko Drum', 'Melodic Tom', 'Synth Drum', 'Reverse Cymbal',
  ];

  // Curated Western instruments are shown with Thai + English names in the
  // same style as the Chinese instruments (English (ไทย)). Programs outside
  // this map keep their legacy English GM name so old .tmsong files still
  // display sensibly.
  const GM_DISPLAY_NAMES = {
    1: ['Acoustic Grand Piano', 'เปียโนอะคูสติกแกรนด์'],
    5: ['Electric Piano 1', 'เปียโนไฟฟ้า 1'],
    7: ['Harpsichord', 'ฮาร์ปซิคอร์ด'],
    12: ['Vibraphone', 'ไวบราโฟน'],
    17: ['Drawbar Organ', 'ออร์แกนดรอว์บาร์'],
    25: ['Acoustic Guitar - Nylon', 'กีตาร์อะคูสติกสายไนลอน'],
    26: ['Acoustic Guitar - Steel', 'กีตาร์อะคูสติกสายเหล็ก'],
    33: ['Acoustic Bass', 'เบสอะคูสติก'],
    34: ['Electric Bass - Finger', 'เบสไฟฟ้าแบบเล่นนิ้ว'],
    41: ['Violin', 'ไวโอลิน'],
    42: ['Viola', 'วิโอลา'],
    43: ['Cello', 'เชลโล'],
    44: ['Contrabass', 'ดับเบิลเบส'],
    46: ['Orchestral Harp', 'ฮาร์ปออร์เคสตรา'],
    47: ['Timpani', 'ทิมปานี'],
    49: ['String Ensemble 1', 'วงเครื่องสาย 1'],
    53: ['Choir Aahs', 'คอรัสเสียงอา'],
    57: ['Trumpet', 'ทรัมเป็ต'],
    58: ['Trombone', 'ทรอมโบน'],
    61: ['French Horn', 'ฮอร์นฝรั่งเศส'],
    62: ['Brass Section', 'กลุ่มเครื่องทองเหลือง'],
    66: ['Tenor Sax', 'แซกโซโฟนเทเนอร์'],
    69: ['Oboe', 'โอโบ'],
    72: ['Clarinet', 'คลาริเนต'],
    74: ['Flute', 'ฟลูต'],
    76: ['Pan Flute', 'แพนฟลูต'],
    81: ['Lead 1 - Square', 'ลีด 1 คลื่นสี่เหลี่ยม'],
    82: ['Lead 2 - Sawtooth', 'ลีด 2 คลื่นฟันเลื่อย'],
    89: ['Pad 1 - New Age', 'แพด 1 นิวเอจ'],
    91: ['Pad 3 - Polysynth', 'แพด 3 โพลีซินธ์'],
    93: ['Pad 5 - Bowed', 'แพด 5 คันชัก'],
    101: ['FX 3 - Crystal', 'เอฟเฟกต์ 3 คริสตัล'],
    109: ['Kalimba', 'คาลิมบา'],
    119: ['Synth Drum', 'ซินธ์กลอง'],
  };

  // Loudness calibration measured at C4 (60), velocity 0.8, 48 kHz, 1 s.
  // Targets per engine family keep quiet presets audible and stop reed/brass
  // patches from clipping the master bus without changing their timbre.
  const GAIN_TRIM = {
  'gm-1': 1.22, 'gm-2': 1.36, 'gm-3': 1.36, 'gm-4': 1.36, 'gm-5': 1.36, 'gm-6': 0.5, 'gm-7': 2.21,
  'gm-8': 1.47, 'gm-9': 0.5, 'gm-10': 1.25, 'gm-11': 0.5, 'gm-12': 1.09, 'gm-13': 1.09,
  'gm-14': 1.25, 'gm-16': 1.91, 'gm-17': 1.23, 'gm-18': 1.23, 'gm-19': 0.7, 'gm-20': 0.69,
  'gm-21': 0.63, 'gm-22': 0.87, 'gm-23': 0.85, 'gm-24': 0.87, 'gm-25': 1.27, 'gm-26': 0.79,
  'gm-27': 0.79, 'gm-28': 0.79, 'gm-29': 0.79, 'gm-30': 0.79, 'gm-31': 0.79, 'gm-32': 0.79,
  'gm-33': 1.1, 'gm-34': 1.1, 'gm-35': 1.1, 'gm-36': 1.1, 'gm-37': 1.1, 'gm-38': 1.1,
  'gm-39': 0.85, 'gm-40': 0.85, 'gm-41': 0.74, 'gm-42': 0.88, 'gm-43': 1.12, 'gm-44': 1.52,
  'gm-46': 1.73, 'gm-47': 1.59, 'gm-49': 0.89, 'gm-50': 0.89, 'gm-51': 0.88, 'gm-52': 0.88,
  'gm-53': 0.87, 'gm-54': 1.11, 'gm-55': 0.87, 'gm-56': 0.5, 'gm-57': 0.62, 'gm-58': 0.61,
  'gm-59': 0.6, 'gm-60': 0.57, 'gm-61': 0.56, 'gm-62': 0.53, 'gm-63': 0.52, 'gm-64': 0.5,
  'gm-65': 0.53, 'gm-66': 0.53, 'gm-67': 0.53, 'gm-68': 0.53, 'gm-69': 0.53, 'gm-70': 0.53,
  'gm-71': 0.68, 'gm-72': 0.53, 'gm-73': 0.58, 'gm-74': 0.58, 'gm-75': 0.58, 'gm-76': 0.58,
  'gm-77': 0.58, 'gm-78': 0.58, 'gm-79': 0.5, 'gm-80': 0.58, 'gm-81': 0.62, 'gm-82': 0.85,
  'gm-83': 0.86, 'gm-84': 0.86, 'gm-85': 0.86, 'gm-86': 0.86, 'gm-87': 0.86, 'gm-88': 0.86,
  'gm-89': 0.9, 'gm-90': 0.9, 'gm-91': 0.9, 'gm-92': 0.9, 'gm-93': 0.63, 'gm-94': 0.9,
  'gm-95': 0.9, 'gm-96': 0.9, 'gm-97': 0.5, 'gm-98': 0.87, 'gm-99': 0.5, 'gm-100': 0.87,
  'gm-101': 0.5, 'gm-102': 0.87, 'gm-103': 0.5, 'gm-104': 0.87, 'gm-105': 1.59, 'gm-106': 1.59,
  'gm-107': 1.59, 'gm-108': 1.59, 'gm-109': 1.1, 'gm-110': 0.59, 'gm-111': 0.61, 'gm-112': 0.6,
  'gm-113': 1.15, 'gm-114': 2.58, 'gm-115': 1.15, 'gm-116': 2.13, 'gm-117': 1.15, 'gm-118': 1.24,
  'gm-119': 1.15, 'gm-120': 2.05, 'erhu': 0.5, 'guzheng': 1.32, 'pipa': 1.7, 'dizi': 0.66,
  'xiao': 0.79, 'suona': 0.56, 'yangqin': 1.17, 'sheng': 0.69, 'hulusi': 0.51, 'gong': 0.69,
  'cha': 1.8,
  };

  function presetForProgram(program) {
    const index = clamp(Math.floor(program), 1, 120);
    const name = GM_NAMES[index - 1];
    let engine = 'subtractive';
    let params = {};
    if (index <= 8) { engine = index === 6 ? 'fm' : 'karplus'; params = index === 1 ? { brightness: 0.45, damping: 0.998, maxTime: 8, pianoBody: 1 } : index === 7 ? { brightness: 0.85, damping: 0.996, maxTime: 4 } : index === 8 ? { brightness: 0.65, damping: 0.994, maxTime: 3 } : { brightness: 0.6, damping: 0.997, maxTime: 6 }; }
    else if (index === 9) { engine = 'fm'; params = { ratio: 3.5, index: 1.5, indexDecay: 0.12 }; }
    else if (index === 10 || index === 14) { engine = 'modal'; params = { modes: 4, inharmonicity: 0.02, damping: 4.5, tilt: 0.6, maxTime: 4 }; }
    else if (index === 11) { engine = 'fm'; params = { ratio: 4, index: 2.2, indexDecay: 0.15 }; }
    else if (index === 12 || index === 13 || index === 15) { engine = 'modal'; params = { modes: 6, inharmonicity: index === 15 ? 0.04 : 0.01, damping: index === 15 ? 1.6 : 3.5, modeDecay: 0.55, tilt: 0.7, mallet: 0.12, maxTime: index === 15 ? 6 : 4 }; }
    else if (index === 16) { engine = 'karplus'; params = { brightness: 0.8, damping: 0.996, maxTime: 4 }; }
    else if (index >= 17 && index <= 20) { engine = 'additive'; params = index === 20 ? { harmonics: [1, 0.7, 0.5, 0.4, 0.3, 0.25, 0.2, 0.18, 0.1], attack: 0.03, release: 0.25 } : { harmonics: (index === 19 ? [1, 0.8, 0.5, 0.3, 0.15, 0.08] : [1, 0.65, 0.4, 0.28, 0.2, 0.14, 0.1, 0.07]), percussion: index === 18 ? 1.2 : 0, rotate: index === 17 ? 6 : 0 }; }
    else if (index === 21 || index === 22 || index === 24) { engine = 'subtractive'; params = { waveform: index === 21 ? 'square' : 'saw', cutoff: 1600, resonance: 0.7 }; }
    else if (index === 23) { engine = 'subtractive'; params = { waveform: 'saw', cutoff: 1400, resonance: 0.8, detune: 0.004 }; }
    else if (index >= 25 && index <= 32) { engine = index <= 25 ? 'karplus' : 'subtractive'; params = index <= 25 ? { brightness: 0.55, damping: 0.996, maxTime: 5 } : { waveform: 'saw', cutoff: 1500, filterEnv: 1.2, resonance: 1.1, gain: 0.7 }; }
    else if (index >= 33 && index <= 40) { engine = index >= 39 ? 'subtractive' : 'karplus'; params = index >= 39 ? { waveform: 'saw', cutoff: 900, filterEnv: 1.4, resonance: 1.0 } : { brightness: 0.35, damping: 0.995, maxTime: 5, sustain: 0.5 }; }
    else if (index >= 41 && index <= 45) {
      // Body resonances follow the acoustic family: violin/viola/cello/
      // contrabass get progressively larger, lower-tuned bodies.
      const bodies = [450, 300, 260, 100, 450];
      engine = 'bowed';
      params = { brightness: index === 44 ? 0.42 : 0.52, body: bodies[index - 41], bow: index === 45 ? 0.38 : 0.5, vibrato: index === 45 ? 0.3 : 0.65, decayAmt: 0.996 };
    }
    else if (index === 46) { engine = 'karplus'; params = { brightness: 0.75, damping: 0.997, maxTime: 5, sustain: 0.3 }; }
    else if (index === 47) { engine = 'karplus'; params = { brightness: 0.7, damping: 0.996, maxTime: 5 }; }
    else if (index === 48) { engine = 'modal'; params = { modes: 5, inharmonicity: 0.02, damping: 1.8, tilt: 0.65, mallet: 0.15, maxTime: 4 }; }
    else if (index >= 49 && index <= 52) { engine = index >= 51 ? 'subtractive' : 'bowed'; params = index >= 51 ? { waveform: 'saw', cutoff: 2100, resonance: 0.7, detune: 0.009, attack: 0.08, release: 0.35 } : { brightness: 0.5, body: 380, bow: 0.35, vibrato: 0.45, decayAmt: 0.997 }; }
    else if (index >= 53 && index <= 55) { engine = 'subtractive'; params = { waveform: 'saw', cutoff: 1200, resonance: 0.9, attack: 0.05, release: 0.3, formant: index === 54 ? [{ freq: 700, gain: 1.4, q: 4 }, { freq: 1200, gain: 1.0, q: 5 }, { freq: 2600, gain: 0.6, q: 6 }] : null }; }
    else if (index === 56) { engine = 'subtractive'; params = { waveform: 'square', cutoff: 1000, resonance: 1.2, filterEnv: 2.4, gain: 0.8 }; }
    else if (index >= 57 && index <= 64) {
      // Brass formants follow orchestral references: trumpet 1.2-1.4 kHz,
      // trombone 0.6-0.8 kHz, tuba 0.2-0.4 kHz, French horn 0.4-0.5 kHz.
      const brassFormants = { 57: 1250, 58: 700, 59: 300, 60: 1400, 61: 450, 62: 800, 63: 1000, 64: 1000 };
      engine = 'wind';
      params = { brightness: 0.55 + (index - 57) * 0.02, formant: brassFormants[index], breath: index <= 60 ? 0.12 : 0.18, reed: 0.3 };
    }
    else if (index >= 65 && index <= 72) {
      // Reed formants: oboe ~1.4 kHz, English horn ~930 Hz, bassoon
      // ~480 Hz, clarinet ~1.6 kHz; saxophones sit around 1.1 kHz.
      const reedFormants = { 65: 1100, 66: 1100, 67: 1100, 68: 1100, 69: 1400, 70: 930, 71: 480, 72: 1600 };
      engine = 'wind';
      params = { brightness: 0.5, formant: reedFormants[index], breath: 0.16, reed: index === 71 ? 0.36 : (index === 72 ? 0.2 : 0.24) };
    }
    else if (index >= 73 && index <= 80) {
      // Flute family: flute ~800 Hz, piccolo/whistle ~1.6 kHz.
      const fluteFormants = { 73: 1600, 74: 800, 75: 1000, 76: 900, 77: 600, 78: 900, 79: 1600, 80: 1100 };
      engine = 'wind';
      params = { brightness: index === 73 || index === 79 ? 0.55 : 0.45, formant: fluteFormants[index], breath: 0.34, reed: 0.04 };
    }
    else if (index >= 81 && index <= 88) { engine = 'subtractive'; params = { waveform: index === 81 ? 'square' : index === 82 ? 'saw' : 'triangle', cutoff: 2400, resonance: 1.1, filterEnv: 2, lfoRate: 5.5, lfoDepth: index >= 85 ? 0.25 : 0.05, detune: 0.01 }; }
    else if (index >= 89 && index <= 96) { engine = index === 93 ? 'bowed' : 'subtractive'; params = index === 93 ? { brightness: 0.75, body: 900, bow: 0.2, decayAmt: 0.997 } : { waveform: 'saw', cutoff: 1300, resonance: 0.8, attack: 0.12, release: 0.45, detune: 0.012, lfoRate: 0.8, lfoDepth: 0.2 }; }
    else if (index >= 97 && index <= 104) { engine = index % 2 ? 'fm' : 'additive'; params = index % 2 ? { ratio: 3 + (index % 5), index: 2, indexDecay: 0.5, feedback: 0.3, release: 0.4, attack: 0.05 } : { harmonics: [0.5, 0.3, 0.7, 0.2, 0.55, 0.15, 0.4, 0.1], attack: 0.08, release: 0.5 }; }
    else if (index >= 105 && index <= 112) { engine = index <= 108 ? 'karplus' : (index === 109 ? 'modal' : index === 110 ? 'wind' : index === 111 ? 'bowed' : 'wind'); params = index === 109 ? { modes: 4, inharmonicity: 0.005, damping: 4.5, mallet: 0.1 } : index === 110 ? { brightness: 0.5, formant: 900, breath: 0.25, reed: 0.35 } : index === 112 ? { brightness: 0.75, formant: 1500, breath: 0.12, reed: 0.4 } : { brightness: 0.7, damping: 0.996, maxTime: 4 }; }
    else if (index >= 113 && index <= 120) {
      const isPitchedPerc = index === 113 || index === 115;
      engine = isPitchedPerc ? 'modal' : 'drum';
      const drumMap = { 114: 'cowbell', 116: 'woodblock', 117: 'tomLow', 118: 'tomHigh', 119: 'snare', 120: 'crash' };
      params = engine === 'drum'
        ? { drum: drumMap[index], gain: 0.85 }
        : { modes: 5, inharmonicity: 0.03, damping: 3.5, tilt: 0.66, mallet: 0.15 };
    }
    const normalized = Object.assign({}, ENGINE_DEFAULTS[engine], params);
    if (GAIN_TRIM['gm-' + index]) normalized.gain = num(normalized.gain, 1) * GAIN_TRIM['gm-' + index];
    const localized = GM_DISPLAY_NAMES[index];
    const displayName = localized ? `${localized[0]} (${localized[1]})` : name;
    return {
      id: 'gm-' + index,
      program: index,
      name: index + '. ' + displayName,
      engine,
      params: normalized,
    };
  }

  // Curated main General MIDI instruments shown in Sound Tool; the full
  // presetForProgram() map stays available for legacy .tmsong files.
  const MAIN_GM_PROGRAMS = [
    1, 5, 7, 12, 17, 25, 26, 33, 34, 41, 42, 43, 44, 46, 47, 49, 53,
    57, 58, 61, 62, 66, 69, 72, 74, 76, 81, 82, 89, 91, 93, 101, 109, 119,
  ];
  const GM_INSTRUMENTS = MAIN_GM_PROGRAMS.map(program => presetForProgram(program));

  const CHINESE_INSTRUMENTS = [
    { id: 'erhu', name: 'Erhu (เอ้อหู)', engine: 'bowed', params: { brightness: 0.55, body: 950, bow: 0.55, decayAmt: 0.994, vibrato: 1.1, attack: 0.05, release: 0.2, gain: 0.78 } },
    { id: 'guzheng', name: 'Guzheng (กู่เจิง)', engine: 'karplus', params: { brightness: 0.72, damping: 0.997, maxTime: 5, pluckPos: 0.18, gain: 0.95 } },
    { id: 'pipa', name: 'Pipa (ผีผา)', engine: 'karplus', params: { brightness: 0.8, damping: 0.995, maxTime: 3, pluckPos: 0.12, gain: 0.95 } },
    { id: 'dizi', name: 'Dizi (ตี๋จื่อ)', engine: 'wind', params: { brightness: 0.58, formant: 1500, breath: 0.4, reed: 0.03, attack: 0.025, release: 0.15 } },
    { id: 'xiao', name: 'Xiao (เซียว)', engine: 'wind', params: { brightness: 0.4, formant: 900, breath: 0.35, reed: 0.02, attack: 0.08, release: 0.25 } },
    { id: 'suona', name: 'Suona (สั่วน่า)', engine: 'wind', params: { brightness: 0.78, formant: 1700, breath: 0.12, reed: 0.46, attack: 0.02, release: 0.12, gain: 0.7 } },
    { id: 'yangqin', name: 'Yangqin (หยางฉิน)', engine: 'modal', params: { modes: 6, inharmonicity: 0.018, damping: 4.2, tilt: 0.64, mallet: 0.16, maxTime: 4 } },
    { id: 'sheng', name: 'Sheng (เซิง)', engine: 'additive', params: { harmonics: [1, 0.7, 0.5, 0.36, 0.25, 0.18], attack: 0.04, release: 0.18, detune: 0.004, gain: 0.62 } },
    { id: 'hulusi', name: 'Hulusi (หูหลูซือ)', engine: 'wind', params: { brightness: 0.42, formant: 1250, breath: 0.3, reed: 0.16, attack: 0.035, release: 0.22 } },
    { id: 'gong', name: 'Gong (ฆ้อง)', engine: 'drum', params: { drum: 'gong', gain: 0.95, attack: 0.001 } },
    { id: 'cha', name: 'Cha cymbals (ฉาบ)', engine: 'drum', params: { drum: 'cha', gain: 0.85, attack: 0.001 } },
  ].map(x => {
    const params = Object.assign({}, ENGINE_DEFAULTS[x.engine], x.params);
    if (GAIN_TRIM[x.id]) params.gain = num(params.gain, 1) * GAIN_TRIM[x.id];
    return { ...x, params };
  });

  function createVoice(spec) {
    const engine = spec.engine || 'karplus';
    switch (engine) {
      case 'karplus': return new KarplusVoice(spec);
      case 'bowed': return new BowedVoice(spec);
      case 'wind': return new WindVoice(spec);
      case 'modal': return new ModalVoice(spec);
      case 'fm': return new FMVoice(spec);
      case 'additive': return new AdditiveVoice(spec);
      case 'subtractive': return new SubtractiveVoice(spec);
      case 'drum': return new DrumVoice(spec);
      default: return new KarplusVoice(spec);
    }
  }

  function normalizeParams(engine, params) {
    return Object.assign({}, ENGINE_DEFAULTS[engine] || {}, params || {});
  }

  return {
    SAMPLE_RATE, TAU, TUNING_REFERENCE, GM_NAMES, GM_DISPLAY_NAMES, MAIN_GM_PROGRAMS, GM_INSTRUMENTS, CHINESE_INSTRUMENTS, ENGINE_DEFAULTS, DRUM_MAP,
    midiToFreq, presetForProgram, createVoice, normalizeParams,
  };
});
