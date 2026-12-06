export class VoiceJoinSound {
  private context: AudioContext | null = null;
  private output: GainNode | null = null;
  private muted = false;

  unlock() {
    try {
      if (!this.context || this.context.state === 'closed') {
        this.context = new AudioContext();
        this.output = this.context.createGain();
        this.output.gain.value = this.muted ? 0 : 1;
        this.output.connect(this.context.destination);
      }
      void this.context.resume().catch(() => {});
    } catch {
      return;
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.context && this.output) this.output.gain.setValueAtTime(muted ? 0 : 1, this.context.currentTime);
  }

  play() {
    const context = this.context;
    const output = this.output;
    if (this.muted || !context || !output || context.state !== 'running') return;
    try {
      const start = context.currentTime;
      for (const [frequency, offset] of [[659.25, 0], [880, 0.075]]) {
        const oscillator = context.createOscillator();
        const volume = context.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.value = frequency;
        volume.gain.setValueAtTime(0, start + offset);
        volume.gain.linearRampToValueAtTime(0.065, start + offset + 0.012);
        volume.gain.exponentialRampToValueAtTime(0.001, start + offset + 0.19);
        oscillator.connect(volume);
        volume.connect(output);
        oscillator.onended = () => { oscillator.disconnect(); volume.disconnect(); };
        oscillator.start(start + offset);
        oscillator.stop(start + offset + 0.2);
      }
    } catch {
      return;
    }
  }

  dispose() {
    const context = this.context;
    this.context = null;
    this.output = null;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  }
}
