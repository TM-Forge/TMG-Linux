// SPDX-License-Identifier: GPL-3.0-or-later
// TMR Sound Tool realtime synth AudioWorklet. Uses TmgSynthEngines loaded
// before this module with audioWorklet.addModule('synth-engines.js').
class TmgSynthProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.voices = new Map();
    this.nextId = 1;
    this.scratch = new Float32Array(128 * 2);
    this.meterCounter = 0;
    this.port.onmessage = (event) => {
      const msg = event.data || {};
      if (msg.type === 'noteOn') {
        const Engines = globalThis.TmgSynthEngines;
        if (!Engines) return;
        const id = msg.id || this.nextId++;
        const voice = Engines.createVoice({
          engine: msg.engine,
          params: msg.params,
          freq: msg.freq,
          velocity: msg.velocity,
          sampleRate,
          midi: msg.midi,
          id,
        });
        this.voices.set(id, voice);
        this.port.postMessage({ type: 'started', id });
      } else if (msg.type === 'noteOff') {
        const v = this.voices.get(msg.id);
        if (v) v.noteOff();
      } else if (msg.type === 'allOff') {
        for (const v of this.voices.values()) v.noteOff();
      }
    };
  }
  process(inputs, outputs) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const frames = out[0].length;
    const channels = out.length;
    const st = this.scratch;
    const scratch = st.length >= frames * 2 ? st : new Float32Array(frames * 2);
    scratch.fill(0, 0, frames * 2);
    if (this.voices.size > 0) {
      for (const [id, voice] of this.voices) {
        const vbuf = new Float32Array(frames * 2);
        const done = voice.renderBlock(vbuf, frames, 2);
        for (let i = 0; i < frames * 2; i++) scratch[i] += vbuf[i];
        if (done) this.voices.delete(id);
      }
    }
    let peak = 0;
    for (let i = 0; i < frames; i++) {
      let l = scratch[i * 2], r = scratch[i * 2 + 1];
      if (l > 1) l = 1; else if (l < -1) l = -1;
      if (r > 1) r = 1; else if (r < -1) r = -1;
      out[0][i] = l;
      if (channels > 1) out[1][i] = r;
      const m = Math.max(Math.abs(l), Math.abs(r));
      if (m > peak) peak = m;
    }
    this.meterCounter++;
    if (this.meterCounter >= 8) {
      this.meterCounter = 0;
      this.port.postMessage({ type: 'level', value: peak, voices: this.voices.size });
    }
    return true;
  }
}
registerProcessor('tmg-synth-processor', TmgSynthProcessor);
