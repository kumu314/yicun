// 山地天气（WP7）：按区域/海拔给一层可关的雾与山顶雪。
//
// 只做视觉：不改地形、不改巡逻路径、不改命中判定；默认关（features.ts 的 weather）。
// 雾的起止距离刻意留出近身可读区：所有天气下 10 m 内几乎无雾，敌人起手/刀光不被糊住。
// 雪用薄实例小球（一个 draw call），低档减量，避免粒子和后处理在低端机上回退帧率。

export type WeatherZone = "clear" | "pine" | "summit";
export type TierName = "low" | "mid" | "high";

export type WeatherTarget = Readonly<{
  zone: WeatherZone;
  fogStart: number;
  fogEnd: number;
  /** 线性雾颜色，0..1。 */
  fog: readonly [number, number, number];
  /** 0..1：山顶雪量；松林雾只靠 scene fog，不加雪。 */
  snow: number;
  /** 横向风（m/s 量级），只影响雪/雾的视觉漂移。 */
  wind: number;
}>;

export type WeatherState = Readonly<{
  zone: WeatherZone;
  fogStart: number;
  fogEnd: number;
  fog: readonly [number, number, number];
  snow: number;
  wind: number;
}>;

/** 与 environment.ts 的初始雾一致：晴天/无天气时的基线。 */
export const CLEAR_FOG = { start: 95, end: 490, color: [0.765, 0.812, 0.784] as const };
export const CLEAR_WEATHER: WeatherState = {
  zone: "clear",
  fogStart: CLEAR_FOG.start,
  fogEnd: CLEAR_FOG.end,
  fog: CLEAR_FOG.color,
  snow: 0,
  wind: 0,
};

/** 松林带（松林伏击/山路中段）与山顶（含最后一段山脊）。 */
export const PINE_ZONE = { minZ: 55, maxZ: 140 } as const;
export const SUMMIT_Z_MIN = -120;
export const SUMMIT_Y_MIN = 112;

const PINE: WeatherTarget = {
  zone: "pine",
  fogStart: 10,
  fogEnd: 110,
  fog: [0.79, 0.84, 0.81],
  snow: 0,
  wind: 0.35,
};

const SUMMIT: WeatherTarget = {
  zone: "summit",
  fogStart: 20,
  fogEnd: 190,
  fog: [0.875, 0.905, 0.925],
  snow: 1,
  wind: 1.1,
};

const CLEAR: WeatherTarget = {
  zone: "clear",
  fogStart: CLEAR_FOG.start,
  fogEnd: CLEAR_FOG.end,
  fog: CLEAR_FOG.color,
  snow: 0,
  wind: 0,
};

export function weatherZoneAt(x: number, z: number, y: number): WeatherZone {
  // 山顶优先：最后一段山脊海拔先到 112 m，即使 z 还在 -118 左右也开始飘雪。
  if (z <= SUMMIT_Z_MIN || y >= SUMMIT_Y_MIN) return "summit";
  if (z > PINE_ZONE.minZ && z <= PINE_ZONE.maxZ) return "pine";
  return "clear";
}

export function weatherTargetAt(x: number, z: number, y: number): WeatherTarget {
  const zone = weatherZoneAt(x, z, y);
  return zone === "summit" ? SUMMIT : zone === "pine" ? PINE : CLEAR;
}

/** 线性雾在某个距离的浓度（0 = 完全清楚，1 = 全雾）；用来断言近身起手不被雾遮。 */
export function fogFactorAt(distance: number, target: Pick<WeatherTarget, "fogStart" | "fogEnd">): number {
  if (distance <= target.fogStart) return 0;
  if (distance >= target.fogEnd) return 1;
  return (distance - target.fogStart) / (target.fogEnd - target.fogStart);
}

/** 指数趋近，避免跨区时雾墙瞬移；dt 用真实帧时间。 */
export function stepWeather(current: WeatherState, target: WeatherTarget, dt: number): WeatherState {
  const k = 1 - Math.exp(-Math.max(0, dt) * 2.2);
  const lerp = (a: number, b: number) => a + (b - a) * k;
  return {
    zone: target.zone,
    fogStart: lerp(current.fogStart, target.fogStart),
    fogEnd: lerp(current.fogEnd, target.fogEnd),
    fog: [
      lerp(current.fog[0], target.fog[0]),
      lerp(current.fog[1], target.fog[1]),
      lerp(current.fog[2], target.fog[2]),
    ],
    snow: lerp(current.snow, target.snow),
    wind: lerp(current.wind, target.wind),
  };
}

/** 低档也要看得见雪：低档仍有 120 片，只是比高档少；一个薄实例网格 = 一个 draw call。 */
export function snowCapacity(tier: TierName): number {
  return tier === "low" ? 120 : tier === "mid" ? 260 : 420;
}
