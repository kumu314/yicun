// 种子 PRNG（v3 §11.2）：判定/巡逻/天气一律走确定性随机，判定路径禁止 Math.random。
//
// 口径：seed(campId, slice, saveFlags, step) 把同一场战斗的随机拆成可复现的片段；
// 每个敌人自己持有一个 rngState（由 id 播种），单步推进不改全局状态，
// 因此同种子 + 同输入序列 → 同结果，Node 逻辑测试可直接断言。

/** 32 位整数混洗 + 字符串 FNV-1a，任意参数拼成同一个 uint32 种子。 */
export function hashSeed(...parts: ReadonlyArray<string | number>): number {
  let h = 0x9e3779b9 >>> 0;
  for (const part of parts) {
    const text = typeof part === "number" ? `#${part | 0}` : part;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    h = Math.imul(h ^ 0x2f, 0x01000193) >>> 0;
  }
  // murmur3 fmix32 收尾：相邻整数/短字符串也能散开。
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 19;
  return h >>> 0;
}

/** v3 §11.2 约定的种子入口：同 (campId, slice, saveFlags, step) 永远同种子。 */
export function seed(campId: string, slice: string, saveFlags = 0, step = 0): number {
  return hashSeed("camp", campId, slice, saveFlags | 0, step | 0);
}

/** mulberry32 单步：纯函数，返回 [0,1) 与下一状态。 */
export function nextRandom(state: number): { state: number; value: number } {
  const next = (state + 0x6d2b79f5) >>> 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { state: next, value: ((t ^ (t >>> 14)) >>> 0) / 4294967296 };
}

/** 把一个种子展开成闭包序列（测试/工具用；判定路径用 nextRandom 显式带状态）。 */
export function rngFrom(seedValue: number): () => number {
  let state = seedValue >>> 0;
  return () => {
    const step = nextRandom(state);
    state = step.state;
    return step.value;
  };
}
