// #102 F4：落空音。低、短、闷（正弦 104→88 / 0.07 s），与 hit（三角 173→63 / 0.095 s）、
// parry（三角 870→460 / 0.19 s）在上频段、时长、波形上都不重叠；音量也更轻，默认只给玩家落空发声。
const voices = {
  thrust: { wave: "triangle", start: 232, end: 174, time: 0.16 },
  sweep: { wave: "sine", start: 151, end: 103, time: 0.18 },
  shot: { wave: "triangle", start: 411, end: 318, time: 0.13 },
  hit: { wave: "triangle", start: 173, end: 63, time: 0.095 },
  parry: { wave: "triangle", start: 870, end: 460, time: 0.19 },
  entry: { wave: "sine", start: 185, end: 138, time: 0.24 },
  miss: { wave: "sine", start: 104, end: 88, time: 0.07, gain: 0.05 },
} as const;

export function battleSound() {
  let context: AudioContext | undefined;
  let muted = false;
  return {
    async unlock() {
      if (!window.AudioContext) return;
      context ??= new AudioContext();
      await context.resume().catch(() => {});
    },
    toggle() {
      muted = !muted;
      return !muted;
    },
    play(name: keyof typeof voices, pan = 0) {
      if (muted || !context || context.state !== "running") return;
      const voice = voices[name];
      const start = context.currentTime;
      const tone = context.createOscillator();
      const volume = context.createGain();
      const stereo = context.createStereoPanner();
      tone.type = voice.wave;
      tone.frequency.setValueAtTime(voice.start, start);
      tone.frequency.exponentialRampToValueAtTime(voice.end, start + voice.time);
      const peak = "gain" in voice ? voice.gain : 0.11;
      volume.gain.setValueAtTime(0.0001, start);
      volume.gain.exponentialRampToValueAtTime(peak, start + 0.013);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + voice.time);
      stereo.pan.value = pan;
      tone.connect(volume).connect(stereo).connect(context.destination);
      tone.start(start);
      tone.stop(start + voice.time);
      tone.onended = () => {
        tone.disconnect();
        volume.disconnect();
        stereo.disconnect();
      };
    },
  };
}
