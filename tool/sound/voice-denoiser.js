// SPDX-License-Identifier: GPL-3.0-or-later
// VoiceDenoiser from TMS-Linux web/js/voice-denoiser.js (commit d50c383)
// TMS microphone DSP, implemented here without external code, models or WASM.
// 1024-sample spectral analysis / 256-sample hop at 48 kHz. All working arrays
// are allocated once; processing is independent of the incoming block size.
const SIZE = 1024;
const HOP = 256;
const BINS = SIZE / 2 + 1;
// An extra 21.3 ms gives the detector time to open before buffered word onsets.
const LOOKAHEAD = 1024;

class Highpass {
  constructor(rate, cutoff) {
    const angle = 2 * Math.PI * cutoff / rate;
    const alpha = Math.sin(angle) / Math.SQRT2;
    this.b0 = (1 + Math.cos(angle)) / (2 * (1 + alpha));
    this.b1 = -2 * this.b0;
    this.b2 = this.b0;
    this.a1 = -2 * Math.cos(angle) / (1 + alpha);
    this.a2 = (1 - alpha) / (1 + alpha);
    this.z1 = this.z2 = 0;
  }
  sample(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

// Iterative complex transform. Tables and bit reversal are private to TMS.
export class Spectrum {
  constructor() {
    this.reverse = new Uint16Array(SIZE);
    this.cos = new Float64Array(SIZE / 2);
    this.sin = new Float64Array(SIZE / 2);
    for (let i = 0; i < SIZE; i += 1) {
      let source = i, reversed = 0;
      for (let bit = 0; bit < 10; bit += 1) { reversed = (reversed << 1) | (source & 1); source >>= 1; }
      this.reverse[i] = reversed;
      if (i < SIZE / 2) { this.cos[i] = Math.cos(2 * Math.PI * i / SIZE); this.sin[i] = Math.sin(2 * Math.PI * i / SIZE); }
    }
  }
  transform(real, imaginary, inverse = false) {
    for (let i = 0; i < SIZE; i += 1) {
      const j = this.reverse[i];
      if (j > i) {
        const r = real[i], m = imaginary[i];
        real[i] = real[j]; imaginary[i] = imaginary[j]; real[j] = r; imaginary[j] = m;
      }
    }
    for (let length = 2; length <= SIZE; length *= 2) {
      const half = length / 2, stride = SIZE / length;
      for (let base = 0; base < SIZE; base += length) {
        for (let j = 0; j < half; j += 1) {
          const a = base + j, b = a + half, index = j * stride;
          const sine = inverse ? this.sin[index] : -this.sin[index];
          const r = real[b] * this.cos[index] - imaginary[b] * sine;
          const m = real[b] * sine + imaginary[b] * this.cos[index];
          real[b] = real[a] - r; imaginary[b] = imaginary[a] - m;
          real[a] += r; imaginary[a] += m;
        }
      }
    }
    if (inverse) for (let i = 0; i < SIZE; i += 1) { real[i] /= SIZE; imaginary[i] /= SIZE; }
  }
}

export class VoiceDenoiser {
  constructor(rate = 48000, { nearVoice = 40 } = {}) {
    if (rate !== 48000) throw new Error('Voice noise reduction requires 48000 Hz');
    this.closed = false;
    this.configure({ nearVoice });
    this.rawInput = new Float64Array(SIZE);
    this.rawBlock = new Float64Array(HOP);
    this.lastPitch = 0;
    this.lastVoiceRms = 0;
    this.spectrum = new Spectrum();
    this.highpass = [new Highpass(rate, 100), new Highpass(rate, 100)];
    this.input = new Float64Array(SIZE);
    this.output = new Float64Array(SIZE);
    this.block = new Float64Array(HOP);
    this.window = new Float64Array(SIZE);
    this.real = new Float64Array(SIZE);
    this.imaginary = new Float64Array(SIZE);
    this.power = new Float64Array(BINS);
    this.noise = new Float64Array(BINS).fill(1e-10);
    this.gain = new Float64Array(BINS).fill(1);
    this.target = new Float64Array(BINS);
    this.previousPosterior = new Float64Array(BINS);
    this.lookahead = new Float64Array(LOOKAHEAD);
    this.lookaheadIndex = 0;
    this.latencySamples = SIZE + LOOKAHEAD;
    this.speechAge = 1000;
    this.speechLikely = false;
    this.lowWind = false;
    this.pitchInput = new Float64Array(SIZE / 4);
    this.offset = 0;
    this.hold = 0;
    this.voiceVotes = 0;
    this.envelope = 0;
    this.open = false;
    this.wind = false;
    this.windVotes = 0;
    this.windDelay = 0;
    this.confidence = 0;
    this.attack = 1 - Math.exp(-1 / (rate * 0.002));
    this.release = 1 - Math.exp(-1 / (rate * 0.07));
    for (let i = 0; i < SIZE; i += 1) this.window[i] = Math.sin(Math.PI * (i + 0.5) / SIZE);
  }

  configure({ nearVoice }) {
    if (Number.isFinite(nearVoice)) {
      this.nearVoice = Math.max(0, Math.min(100, nearVoice));
      this.minimumVoice = this.nearVoice === 0 ? 0 : 10 ** ((-60 + this.nearVoice * 0.45) / 20);
    }
  }

  analyseVoice() {
    // Average before decimating, then compare candidate pitch periods. The
    // lower voice band must also contain energy: wind alone cannot open a
    // loudness gate just because it is much louder than normal speech.
    const decimated = this.pitchInput;
    let energy = 0;
    for (let i = 0; i < decimated.length; i += 1) {
      const j = i * 4;
      decimated[i] = (this.input[j] + this.input[j + 1] + this.input[j + 2] + this.input[j + 3]) / 4;
      energy += decimated[i] ** 2;
    }
    let periodicity = 0, bestLag = 0;
    if (energy > 0.0001) {
      for (let lag = 20; lag <= 120; lag += 1) {
        let cross = 0, a = 0, b = 0;
        for (let i = lag; i < decimated.length; i += 1) {
          const x = decimated[i], y = decimated[i - lag];
          cross += x * y; a += x * x; b += y * y;
        }
        const correlation = cross / Math.sqrt(Math.max(1e-20, a * b));
        if (correlation > periodicity) { periodicity = correlation; bestLag = lag; }
      }
    }
    let voice = 0, highVoice = 0, low = 0, total = 0, log = 0, sum = 0, count = 0;
    for (let k = 1; k < BINS; k += 1) {
      const frequency = k * 48000 / SIZE, p = this.power[k];
      total += p;
      if (frequency < 140) low += p;
      if (frequency >= 1800 && frequency < 9000) highVoice += p;
      if (frequency >= 180 && frequency < 6000) voice += p;
      if (frequency >= 300 && frequency < 6000) { log += Math.log(p + 1e-20); sum += p; count += 1; }
    }
    const flatness = Math.exp(log / count) / Math.max(1e-20, sum / count);
    const voiceShare = voice / Math.max(1e-20, total);
    const windShare = low / Math.max(1e-20, total);
    const highShare = highVoice / Math.max(1e-20, total);
    let rawPower = 0, filteredPower = 0, clipped = 0;
    for (let i = 0; i < SIZE; i += 1) { rawPower += this.rawInput[i] ** 2; filteredPower += this.input[i] ** 2; if (Math.abs(this.rawInput[i]) >= 0.98) clipped += 1; }
    const rms = Math.sqrt(energy / decimated.length);
    const rawRms = Math.sqrt(rawPower / SIZE);
    const removedLow = 1 - filteredPower / Math.max(1e-20, rawPower);
    // A fricative following a vowel is speech even without periodic pitch.
    // Bounded continuation cannot hold the microphone open on a steady hiss.
    const near = rms > Math.max(0.00045, this.minimumVoice * (this.open ? 0.55 : 1));
    const unvoicedCandidate = near && highShare > 0.65 && windShare < 0.1 && flatness < 0.8;
    const fricative = this.speechAge < 38 && unvoicedCandidate;
    const broadBurst = !fricative && flatness > 0.5 && rawRms > Math.max(0.025, this.lastVoiceRms * 1.8);
    const voicePresent = periodicity > 0.55 && flatness < 0.4 && voiceShare > 0.3;
    const windCandidate = (windShare > 0.55 && periodicity < 0.65) || (removedLow > 0.85 && rawRms > 0.025 && periodicity < 0.4) || broadBurst;
    const wasWind = this.wind, wasOpen = this.open;
    this.windVotes = windCandidate && !(this.open && voicePresent) ? Math.min(4, this.windVotes + 1) : 0;
    this.wind = this.windVotes >= 3 || clipped > SIZE * 0.01;
    // Let already-buffered speech finish before muting a newly detected burst.
    if (this.wind && !wasWind && wasOpen) this.windDelay = this.latencySamples - HOP;
    this.lowWind = windShare > 0.55 && rawRms > 0.025;
    this.confidence = periodicity * Math.min(1, voiceShare / 0.5) * Math.min(1, (1 - flatness) / 0.5);
    const threshold = this.minimumVoice * (this.open ? 0.7 : 1);
    const stablePitch = !this.lastPitch || Math.abs(bestLag - this.lastPitch) / this.lastPitch < 0.3;
    const speech = rms > Math.max(0.00045, threshold) && periodicity > 0.62 && flatness < 0.45 && voiceShare > 0.3 && !this.wind;
    this.voiceVotes = speech ? (stablePitch ? Math.min(4, this.voiceVotes + 1) : 1) : 0;
    this.lastPitch = speech ? bestLag : 0;
    this.speechAge = Math.min(1000, this.speechAge + 1);
    if (this.voiceVotes >= 4) {
      this.hold = 42;
      this.speechAge = 0;
      this.lastVoiceRms = rawRms;
    } else if (fricative && !this.wind && this.open) {
      this.hold = Math.max(this.hold - 1, 18);
    } else this.hold = Math.max(0, this.hold - 1);
    if (this.wind) { this.hold = 0; this.voiceVotes = 0; }
    if (this.minimumVoice > 0 && rms < this.minimumVoice * 0.4) this.hold = Math.min(this.hold, 8);
    this.open = this.hold > 0;
    // Freeze the noise estimate even before the gate has enough votes to open.
    this.speechLikely = this.open || (near && voicePresent) || unvoicedCandidate;

  }

  finishBlock() {
    this.rawInput.copyWithin(0, HOP);
    this.rawInput.set(this.rawBlock, SIZE - HOP);
    this.input.copyWithin(0, HOP);
    this.input.set(this.block, SIZE - HOP);
    for (let i = 0; i < SIZE; i += 1) { this.real[i] = this.input[i] * this.window[i]; this.imaginary[i] = 0; }
    this.spectrum.transform(this.real, this.imaginary);
    for (let k = 0; k < BINS; k += 1) this.power[k] = (this.real[k] ** 2 + this.imaginary[k] ** 2) / (SIZE * SIZE);
    this.analyseVoice();
    for (let k = 0; k < BINS; k += 1) {
      const p = this.power[k];
      // Speech never becomes the noise profile, including word endings.
      if (!this.speechLikely) {
        const speed = p < this.noise[k] ? 0.12 : this.wind ? 0.04 : 0.018;
        this.noise[k] += speed * (p - this.noise[k]);
      }
      const posterior = Math.min(1e6, p / Math.max(this.noise[k], 1e-20));
      // Decision-directed Wiener gain avoids hard spectral subtraction holes.
      const prior = 0.94 * this.gain[k] ** 2 * this.previousPosterior[k] + 0.06 * Math.max(0, posterior - 1);
      let g = Math.sqrt(prior / (1 + prior));
      const frequency = k * 48000 / SIZE;
      const floor = this.speechLikely ? (posterior > 2 ? 0.45 : 0.12) : 0.015;
      if ((this.wind || this.lowWind) && frequency < 140) g *= 0.08;
      this.target[k] = Math.max((this.wind || this.lowWind) && frequency < 140 ? 0.015 : floor, g);
      this.previousPosterior[k] = posterior;
    }
    // Frequency and time smoothing prevent isolated musical-noise bins.
    for (let k = 0; k < BINS; k += 1) {
      const target = (this.target[Math.max(0, k - 1)] + 2 * this.target[k] + this.target[Math.min(BINS - 1, k + 1)]) / 4;
      const speed = target > this.gain[k] ? 0.65 : this.speechLikely ? 0.12 : 0.25;
      this.gain[k] += speed * (target - this.gain[k]);
      this.real[k] *= this.gain[k]; this.imaginary[k] *= this.gain[k];
      if (k > 0 && k < SIZE / 2) { this.real[SIZE - k] = this.real[k]; this.imaginary[SIZE - k] = -this.imaginary[k]; }
    }
    this.spectrum.transform(this.real, this.imaginary, true);
    this.output.copyWithin(0, HOP);
    this.output.fill(0, SIZE - HOP);
    // Four overlapping sine windows have sum of squared weights = 2.
    for (let i = 0; i < SIZE; i += 1) this.output[i] += this.real[i] * this.window[i] * 0.5;
  }

  process(samples) {
    if (this.closed) throw new Error('Voice noise reduction has been closed');
    for (let i = 0; i < samples.length; i += 1) {
      let value = Number.isFinite(samples[i]) ? samples[i] : 0;
      this.rawBlock[this.offset] = value;
      for (const filter of this.highpass) value = filter.sample(value);
      this.block[this.offset] = value;
      const target = this.open || this.windDelay > 0 ? 1 : 0;
      if (this.windDelay > 0) this.windDelay -= 1;
      this.envelope += (target - this.envelope) * (this.open ? this.attack : this.wind ? 0.03 : this.release);
      if (!this.open && this.envelope < 0.0001) this.envelope = 0;
      const delayed = this.lookahead[this.lookaheadIndex];
      this.lookahead[this.lookaheadIndex] = this.output[this.offset];
      this.lookaheadIndex = (this.lookaheadIndex + 1) % LOOKAHEAD;
      samples[i] = delayed * this.envelope;
      this.offset += 1;
      if (this.offset === HOP) { this.finishBlock(); this.offset = 0; }
    }
    return samples;
  }

  destroy() {
    this.closed = true;
    this.input.fill(0); this.output.fill(0); this.block.fill(0);
    this.lookahead.fill(0); this.rawInput.fill(0); this.rawBlock.fill(0);
    this.open = false;
  }
}
