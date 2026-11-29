// Every sound is synthesised on the spot with WebAudio: no audio files, no
// network, and a small, glassy palette that matches the crystal dusk.

export class Sound {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noise = null;
    this.maxGain = 0.22;
    this.volume = 0.8;
    this.muted = false;
  }

  /** Scales every synthesised sound; called by the Settings panel. */
  setVolume(volume, muted = this.muted) {
    this.volume = Math.min(1, Math.max(0, Number(volume) || 0));
    this.muted = Boolean(muted);
    if (this.master) this.master.gain.value = this.muted ? 0 : this.maxGain * this.volume;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.maxGain * this.volume;
    this.master.connect(this.ctx.destination);

    const length = this.ctx.sampleRate * 1.2;
    const noise = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    this.noise = noise;
  }

  tone({ freq, to = freq, type = 'sine', duration = 0.15, gain = 0.5, delay = 0 }) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + duration);
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(env).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  burst({ duration = 0.12, gain = 0.5, freq = 900, q = 1.2, delay = 0 }) {
    if (!this.ctx || !this.noise) return;
    const t0 = this.ctx.currentTime + delay;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = q;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(gain, t0);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    source.connect(filter).connect(env).connect(this.master);
    source.start(t0);
    source.stop(t0 + duration + 0.02);
  }

  mine() {
    this.burst({ freq: 520, duration: 0.14, gain: 0.4 });
    this.tone({ freq: 150, to: 80, type: 'triangle', duration: 0.12, gain: 0.25 });
  }

  build() {
    this.tone({ freq: 300, to: 210, type: 'triangle', duration: 0.11, gain: 0.35 });
    this.burst({ freq: 1800, duration: 0.05, gain: 0.12 });
  }

  pickup() {
    this.tone({ freq: 740, to: 1100, type: 'sine', duration: 0.14, gain: 0.35 });
    this.tone({ freq: 1100, to: 1560, type: 'sine', duration: 0.18, gain: 0.28, delay: 0.1 });
  }

  chime() {
    [1046.5, 1318.5, 1568].forEach((freq, i) => {
      this.tone({ freq, to: freq * 1.005, type: 'sine', duration: 0.42, gain: 0.2, delay: i * 0.055 });
    });
    this.burst({ freq: 3400, duration: 0.16, gain: 0.06, q: 2 });
  }

  flip() {
    this.tone({ freq: 90, to: 520, type: 'sawtooth', duration: 0.4, gain: 0.22 });
    this.burst({ freq: 260, duration: 0.45, gain: 0.22, q: 0.7 });
  }

  denied() {
    this.tone({ freq: 130, to: 96, type: 'square', duration: 0.09, gain: 0.16 });
  }

  win() {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      this.tone({ freq, duration: 0.5, gain: 0.3, delay: i * 0.13, type: 'triangle' });
    });
  }

  lose() {
    [392, 311, 233, 155].forEach((freq, i) => {
      this.tone({ freq, to: freq * 0.92, duration: 0.5, gain: 0.26, delay: i * 0.16, type: 'sine' });
    });
  }
}
