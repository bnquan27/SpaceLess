export function observeLocalSpeech(track: MediaStreamTrack, onSpeaking: (speaking: boolean) => void, onUnavailable: () => void): () => void {
  const context = new AudioContext();
  const source = context.createMediaStreamSource(new MediaStream([track]));
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0;
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  let lastSound = -Infinity;
  let speaking = false;
  let stopped = false;
  const timer = window.setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
    const now = performance.now();
    if (rms >= 0.015) lastSound = now;
    const next = track.enabled && track.readyState === "live" && now - lastSound < 180;
    if (next !== speaking) { speaking = next; onSpeaking(next); }
  }, 40);
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    window.clearInterval(timer);
    source.disconnect();
    analyser.disconnect();
    void context.close();
  };
  void context.resume().catch(() => { if (!stopped) { cleanup(); onUnavailable(); } });
  return cleanup;
}
