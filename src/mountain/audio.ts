// 山地模式的程序化音效：全部用 WebAudio 合成，零音频文件。
//
// 分工：本文件只负责「事件 → 声音」和合成；世界/战斗层不依赖声音，
// main.ts 把 WorldEvent 流进来，静音/后台暂停也在这一层处理。

import type { WorldEvent } from "./world.ts";
import { PENTATONIC, musicStepSeconds, type MusicState } from "./music.ts";

export type SoundName =
  | "whoosh" | "heavyWhoosh" | "telegraph"
  | "hit" | "hurt" | "block" | "shieldBlock" | "shieldBreak" | "disarm" | "parry" | "guardBreak" | "execute"
  | "roll" | "kill" | "bow" | "arrow" | "arrowMiss"
  | "campEngaged" | "campCleared" | "death" | "respawn" | "weapon"
  | "gong" | "drum" | "step"
  // WP5：神龛（低而长的钵音）、遗物（短促三音磬）、神龛升级（暖色两音上挑）
  | "shrineBell" | "relicFind" | "shrineUpgrade";

/** 纯函数：世界事件 → 音效名；没有对应音效返回 null（逻辑测试直接断言它）。 */
export function soundForWorldEvent(event: WorldEvent): SoundName | null {
  switch (event.kind) {
    case "swing":
      return event.attackKind === "normal" ? "whoosh" : event.attackKind === "red" ? "telegraph" : "heavyWhoosh";
    case "hit":
      return event.target === "player" ? "hurt" : "hit";
    case "block":
      return "block";
    case "shieldBlock":
      return "shieldBlock";
    case "shieldBreak":
      return "shieldBreak";
    case "disarm":
      return "disarm";
    case "parry":
      return "parry";
    case "guardBreak":
      return "guardBreak";
    case "execute":
      return "execute";
    case "roll":
      return "roll";
    case "kill":
      return "kill";
    case "shot":
      return "bow";
    case "arrowHit":
      return "arrow";
    case "arrowMiss":
      return "arrowMiss";
    case "camp":
      return event.state === "cleared" ? "campCleared" : "campEngaged";
    case "gong":
      return "gong";
    case "died":
      return "death";
    case "respawn":
      return "respawn";
    case "weapon":
      return "weapon";
    case "relic":
      return "relicFind";
    case "shrine":
      return "shrineBell";
    default:
      return null;
  }
}

const MUTE_KEY = "yicun.mountain.muted";

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeMuted(muted: boolean) {
  try {
    localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    // 隐私模式：只在本次会话生效。
  }
}

export type Audio = Readonly<{
  resume(): void;
  suspend(): void;
  setMuted(next: boolean): void;
  muted: boolean;
  state: string;
  play(name: SoundName): void;
  handle(events: readonly WorldEvent[]): void;
  /** WP8：切换配乐状态（title/calm/battle/boss/victory/defeat）。 */
  music(state: MusicState): void;
  readonly musicState: MusicState;
}>;

export function createAudio(): Audio {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let muted = readMuted();
  let noiseBuffer: AudioBuffer | null = null;
  const lastAt = new Map<SoundName, number>();
  let music: MusicState = "title";
  let musicTimer: ReturnType<typeof setInterval> | null = null;
  let nextBeat = 0;
  let beat = 0;

  const ensure = () => {
    if (ctx) return ctx;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);
    const len = Math.floor(ctx.sampleRate * 0.5);
    noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return ctx;
  };

  const tone = (freq: number, dur: number, type: OscillatorType, gain: number, slide = 0, delay = 0) => {
    if (!ctx || !master) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain), t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  };

  const noise = (dur: number, gain: number, hz: number, q = 1, type: BiquadFilterType = "bandpass", delay = 0) => {
    if (!ctx || !master || !noiseBuffer) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(hz, t);
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain), t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(g).connect(master);
    src.start(t);
    src.stop(t + dur + 0.02);
  };

  // —— WP8 配乐调度：每 400 ms 预排 1 s 内的音符，不在渲染帧里合成 ——
  const scheduleMusic = () => {
    if (!ctx || muted || ctx.state !== "running") return;
    const now = ctx.currentTime;
    if (nextBeat < now) nextBeat = now + 0.05;
    while (nextBeat < now + 1.0) {
      const delay = Math.max(0, nextBeat - now);
      const step = beat++;
      const state = music;
      const drone = state === "boss" ? 0.07 : state === "battle" ? 0.05 : 0.035;
      if (step % 4 === 0) tone(73.42, 4.0, "sine", drone, 0, delay);
      const base = 293.66;
      const note = base * PENTATONIC[step % PENTATONIC.length] * (state === "boss" ? 0.5 : 1);
      tone(note, state === "victory" ? 0.9 : 0.55, "triangle", state === "boss" ? 0.06 : state === "battle" ? 0.045 : 0.03, 0, delay);
      if (state === "battle" || state === "boss") {
        noise(0.08, state === "boss" ? 0.09 : 0.05, 180, 0.7, "lowpass", delay);
        tone(65, 0.12, "sine", state === "boss" ? 0.18 : 0.1, -12, delay);
      } else if (state === "victory") {
        tone(base * 2, 0.7, "sine", 0.05, 0, delay);
      } else if (state === "defeat") {
        tone(146.83, 1.8, "sine", 0.06, -60, delay);
      }
      nextBeat += musicStepSeconds(state);
    }
  };
  const startMusic = () => {
    if (musicTimer || !ctx) return;
    nextBeat = ctx.currentTime + 0.05;
    musicTimer = setInterval(scheduleMusic, 400);
  };
  const stopMusic = () => {
    if (musicTimer) {
      clearInterval(musicTimer);
      musicTimer = null;
    }
  };

  const play = (name: SoundName) => {    if (!ctx || muted || ctx.state !== "running") return;
    const now = ctx.currentTime;
    const prev = lastAt.get(name) ?? -1;
    if (now - prev < 0.02) return;
    lastAt.set(name, now);
    switch (name) {
      case "whoosh": noise(0.12, 0.18, 1500, 0.8); break;
      case "heavyWhoosh": noise(0.2, 0.26, 700, 0.7, "lowpass"); tone(90, 0.16, "sine", 0.12, -40); break;
      case "telegraph": tone(880, 0.09, "square", 0.08); tone(1320, 0.12, "triangle", 0.06, 0, 0.05); break;
      case "hit": tone(150, 0.1, "triangle", 0.22, -90); noise(0.07, 0.2, 2400, 0.7); break;
      case "hurt": tone(95, 0.16, "sawtooth", 0.2, -40); noise(0.1, 0.16, 900, 0.6); break;
      case "block": tone(240, 0.06, "square", 0.12); noise(0.05, 0.14, 3200, 2); break;
      // WP6：被盾挡下 = 闷木+铁边的钝响（与格挡的脆铁声、弹反的高音分开）；破盾 = 木裂下坠。
      case "shieldBlock":
        tone(110, 0.12, "triangle", 0.22, -30);
        noise(0.08, 0.16, 620, 1.4, "lowpass");
        tone(520, 0.04, "square", 0.04);
        break;
      case "shieldBreak":
        noise(0.2, 0.24, 1400, 0.9, "bandpass");
        tone(180, 0.24, "sawtooth", 0.16, -120);
        noise(0.1, 0.12, 360, 0.7, "lowpass", 0.05);
        break;
      // v2 缴械：鞭梢抽落兵器的金属回弹（两段下行的清脆铁音 + 落地短噪）。
      case "disarm":
        tone(1240, 0.08, "square", 0.1);
        tone(820, 0.14, "triangle", 0.14, -260, 0.06);
        noise(0.12, 0.12, 2600, 2.2, "bandpass", 0.1);
        break;
      case "parry": tone(1760, 0.18, "sine", 0.16); tone(2640, 0.22, "sine", 0.1, 0, 0.01); noise(0.06, 0.12, 5000, 1.6); break;
      case "guardBreak": tone(140, 0.2, "sawtooth", 0.2, -80); noise(0.18, 0.2, 500, 0.6, "lowpass"); break;
      case "execute": tone(60, 0.5, "sine", 0.4, -18); tone(180, 0.3, "triangle", 0.2, -90); noise(0.2, 0.18, 400, 0.5, "lowpass"); break;
      case "roll": noise(0.16, 0.14, 500, 0.6, "lowpass"); break;
      case "kill": tone(80, 0.25, "triangle", 0.22, -35); break;
      case "bow": tone(320, 0.12, "triangle", 0.12, -140); noise(0.05, 0.1, 2000, 1); break;
      case "arrow": noise(0.05, 0.12, 4000, 1.2); tone(900, 0.05, "sine", 0.05, -300); break;
      case "arrowMiss": tone(110, 0.1, "triangle", 0.12, -30); noise(0.06, 0.12, 700, 0.8, "lowpass"); break;
      case "campEngaged": tone(70, 0.35, "sine", 0.35, -15); break;
      case "campCleared":
        tone(220, 1.1, "sine", 0.22, 0, 0);
        tone(330, 1.1, "sine", 0.16, 0, 0.02);
        tone(440, 0.9, "sine", 0.1, 0, 0.05);
        break;
      case "gong": tone(196, 0.9, "sine", 0.2, 0); tone(294, 0.7, "sine", 0.1, 0, 0.01); break;
      case "shrineBell":
        // 低而长的颂钵：比锣更低、拖得更久，音头不炸。
        tone(110, 2.3, "sine", 0.2, 0);
        tone(220, 1.8, "sine", 0.09, 0, 0.02);
        tone(330, 1.3, "sine", 0.045, 0, 0.06);
        break;
      case "relicFind":
        // 三音上行的短磬（宫—角—徵）：与路引的无声提示、铜锣的长鸣都拉开。
        tone(523.25, 0.22, "triangle", 0.09, 0, 0);
        tone(659.25, 0.22, "triangle", 0.09, 0, 0.11);
        tone(783.99, 0.36, "triangle", 0.11, 0, 0.22);
        tone(1567.98, 0.3, "sine", 0.035, 0, 0.22);
        break;
      case "shrineUpgrade":
        tone(392, 0.32, "sine", 0.13, 0, 0);
        tone(587.33, 0.5, "sine", 0.11, 0, 0.16);
        tone(1174.66, 0.36, "sine", 0.045, 0, 0.2);
        break;
      case "drum": tone(65, 0.25, "sine", 0.4, -20); noise(0.04, 0.1, 300, 0.6, "lowpass"); break;
      case "death": tone(220, 0.7, "sine", 0.2, -160); break;
      case "respawn": tone(330, 0.35, "sine", 0.15, 180); break;
      case "weapon": tone(1200, 0.04, "square", 0.06); break;
      case "step": noise(0.03, 0.05, 350, 0.8, "lowpass"); break;
    }
  };

  return {
    get muted() {
      return muted;
    },
    get state() {
      return ctx?.state ?? "suspended";
    },
    resume() {
      const c = ensure();
      if (c && c.state === "suspended") void c.resume();
      startMusic();
    },
    suspend() {
      stopMusic();
      if (ctx && ctx.state === "running") void ctx.suspend();
    },
    setMuted(next: boolean) {
      muted = next;
      writeMuted(next);
      if (master && ctx) master.gain.setTargetAtTime(next ? 0 : 0.5, ctx.currentTime, 0.01);
      if (next) stopMusic();
      else startMusic();
    },
    play,
    handle(events: readonly WorldEvent[]) {
      for (const event of events) {
        const name = soundForWorldEvent(event);
        if (name) play(name);
      }
    },
    music(state: MusicState) {
      if (state === music) return;
      music = state;
      beat = 0;
      if (ctx) {
        nextBeat = ctx.currentTime + 0.05;
        startMusic();
        scheduleMusic();
      }
    },
    get musicState() {
      return music;
    },
  };
}
