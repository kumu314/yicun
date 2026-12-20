// WP8 配乐状态机（纯逻辑，不碰 WebAudio）：
// 标题 / 平静 / 战斗 / 匪首 / 胜利 / 败北 六态，由 main.ts 每帧喂当前局势。
// 只决定「该放哪段」，实际合成在 audio.ts 的调度器里；测试可直接断言。

export type MusicState = "title" | "calm" | "battle" | "boss" | "victory" | "defeat";

export type MusicInput = Readonly<{
  running: boolean;
  dead: boolean;
  ending: boolean;
  summitCleared: boolean;
  bossNear: boolean;
  foeNear: boolean;
}>;

export const MUSIC_STATES: readonly MusicState[] = ["title", "calm", "battle", "boss", "victory", "defeat"];

/** 优先级：败北 > 胜利/结局 > 匪首 > 战斗 > 平静；未开局是标题。 */
export function musicStateFor(input: MusicInput): MusicState {
  if (!input.running) return "title";
  if (input.dead) return "defeat";
  if (input.ending || input.summitCleared) return "victory";
  if (input.bossNear) return "boss";
  if (input.foeNear) return "battle";
  return "calm";
}

/** 每个状态的节拍长度（秒）：战斗/匪首更密，平静更疏。 */
export function musicStepSeconds(state: MusicState): number {
  switch (state) {
    case "title": return 2.4;
    case "calm": return 1.8;
    case "battle": return 0.75;
    case "boss": return 0.45;
    case "victory": return 1.0;
    case "defeat": return 2.0;
  }
}

/** 五声音阶（宫商角徵羽）的基频比例；配乐只用这组音，避免随机跑调。 */
export const PENTATONIC = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3] as const;
