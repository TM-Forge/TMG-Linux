// SPDX-License-Identifier: GPL-3.0-or-later
// Records microphone input at 48 kHz in 1024-sample chunks for the Sound Tool.
class TmgRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(1024);
    this.filled = 0;
    this.running = true;
    this.port.onmessage = (event) => {
      if (event.data && event.data.type === 'stop') this.running = false;
    };
  }
  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0) {
      const ch = input[0];
      let peak = 0;
      for (let i = 0; i < ch.length; i++) {
        const v = Number.isFinite(ch[i]) ? ch[i] : 0;
        this.buffer[this.filled++] = v;
        const a = Math.abs(v);
        if (a > peak) peak = a;
        if (this.filled >= this.buffer.length) {
          const copy = this.buffer.slice();
          this.port.postMessage({ type: 'chunk', samples: copy }, [copy.buffer]);
          this.filled = 0;
        }
      }
      this.port.postMessage({ type: 'level', value: peak });
    }
    return this.running;
  }
}
registerProcessor('tmg-recorder-processor', TmgRecorderProcessor);
