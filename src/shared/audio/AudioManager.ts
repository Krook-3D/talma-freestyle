/**
 * Small procedural sound layer (no audio files needed): wind that rises with
 * speed, snow carving hiss, rail scrape and one-shot landing thumps/chimes.
 * The AudioContext is unlocked on the first key press.
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private carveGain!: GainNode;
  private grindGain!: GainNode;
  private noise!: AudioBuffer;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.6;
    this.master.connect(ctx.destination);

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      // Slightly brown noise: softer than white noise.
      last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.04;
      data[i] = last * 3.5;
    }

    const wind = this.loop();
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 400;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    wind.connect(this.windFilter).connect(this.windGain).connect(this.master);

    const carve = this.loop();
    const carveFilter = ctx.createBiquadFilter();
    carveFilter.type = 'bandpass';
    carveFilter.frequency.value = 2200;
    carveFilter.Q.value = 0.7;
    this.carveGain = ctx.createGain();
    this.carveGain.gain.value = 0;
    carve.connect(carveFilter).connect(this.carveGain).connect(this.master);

    const grind = this.loop();
    const grindFilter = ctx.createBiquadFilter();
    grindFilter.type = 'bandpass';
    grindFilter.frequency.value = 3800;
    grindFilter.Q.value = 6;
    this.grindGain = ctx.createGain();
    this.grindGain.gain.value = 0;
    grind.connect(grindFilter).connect(this.grindGain).connect(this.master);
  }

  private loop(): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    src.start(0, Math.random() * 1.5);
    return src;
  }

  /** Continuous layers, 0..1 each. */
  setLevels(speed01: number, carve01: number, grind01: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(0.05 + speed01 * 0.55, t, 0.15);
    this.windFilter.frequency.setTargetAtTime(300 + speed01 * 1600, t, 0.2);
    this.carveGain.gain.setTargetAtTime(carve01 * 0.35, t, 0.05);
    this.grindGain.gain.setTargetAtTime(grind01 * 0.25, t, 0.03);
  }

  thump(strength: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(110, t);
    osc.frequency.exponentialRampToValueAtTime(40, t + 0.25);
    g.gain.setValueAtTime(Math.min(1, 0.3 + strength * 0.6), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.35);
    const n = ctx.createBufferSource();
    n.buffer = this.noise;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.5 * strength, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    n.connect(ng).connect(this.master);
    n.start(t, Math.random());
    n.stop(t + 0.3);
  }

  chime(good: boolean): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const notes = good ? [660, 880, 1320] : [300, 220];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = good ? 'triangle' : 'sawtooth';
      const g = ctx.createGain();
      const s = t + i * 0.07;
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(good ? 0.12 : 0.06, s + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.35);
      o.connect(g).connect(this.master);
      o.start(s);
      o.stop(s + 0.4);
    });
  }

  silence(): void {
    this.setLevels(0, 0, 0);
  }
}
