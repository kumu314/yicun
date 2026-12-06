import type { WeaponId } from "../../contracts/v2/realtime.ts";
import type { Sector } from "./geometry.ts";

// 起手 / 有效 / 收招（步）与灰盒空间取自 docs/v2/design.md。
// 剑 7/4/10 合计 21 步：按用户反馈缩短后摇，起手与伤害/射程不动。
export type WeaponSpec = Readonly<{
  windup: number;
  active: number;
  recovery: number;
  min: number;
  max: number;
  halfAngle: number;
  damage: number;
  kind: "thrust" | "sweep" | "shot";
}>;

export const weapons: Record<WeaponId, WeaponSpec> = {
  // 剑 7/4/10 合计 21 步：收招 14→10，起手 7 不变，减少攻击间隔。
  sword: {
    windup: 7,
    active: 4,
    recovery: 10,
    min: 0.45,
    max: 1.55,
    halfAngle: 0.85,
    damage: 26,
    kind: "sweep",
  },
  // 实测问题不在长度、也不在单体伤害，而在一枪同时命中多个目标：
  // 射程 3.15、伤害 52、收招 22 全部保持原值（单挑「高伤换窄扇面」身份不变），
  // 群战收益改由 sim.ts 的 MULTI_HIT_FALLOFF 递减处理。
  spear: {
    windup: 11,
    active: 5,
    recovery: 22,
    min: 1.15,
    max: 3.15,
    halfAngle: 0.35,
    damage: 52,
    kind: "thrust",
  },
  // 鞭：伤害 18→26（与剑同档）、射程 2.6→3.0、收招 23→18——按用户反馈解决「伤害最低、后摇比枪还长」。
  whip: {
    windup: 10,
    active: 5,
    recovery: 18,
    min: 0.6,
    max: 3.0,
    halfAngle: 1.5,
    damage: 26,
    kind: "sweep",
  },
  bow: {
    windup: 18,
    active: 1,
    recovery: 24,
    // #76：近界 3.5 → 1.5。单挑出生距离只有 2.1 米，原值让弓在开局完全打不中。
    // #102 F2：不能贴脸射由 shotFalloff 伤害衰减表达，不再用硬边界。
    // 衰减只惩罚 1.5 米内的贴脸，2.1 米开局仍是满伤，不重演 #76。
    min: 1.5,
    max: 12,
    halfAngle: 0.12,
    damage: 24,
    kind: "shot",
  },
};

// #102 F2：贴脸衰减。0.4–0.6 m 为 0.6×（14 伤），0.6–1.5 m 线性回到 1.0×，
// ≥1.5 m（含 2.1 m 单挑开局）保持满伤 24。避免 3.5 m 全衰减把开局与四敌读数一起改掉。
export function shotFalloff(distance: number): number {
  if (distance >= 1.5) return 1;
  return Math.max(0.6, 0.6 + (0.4 * (distance - 0.6)) / 0.9);
}

export function totalTicks(weapon: WeaponId): number {
  const spec = weapons[weapon];
  return spec.windup + spec.active + spec.recovery;
}

export function bladeShape(weapon: WeaponId): Sector {
  const spec = weapons[weapon];
  return { near: spec.min, far: spec.max, halfAngle: spec.halfAngle };
}

export function activeWindow(weapon: WeaponId): Readonly<{ first: number; last: number }> {
  const spec = weapons[weapon];
  return { first: spec.windup, last: spec.windup + spec.active - 1 };
}

// 敌人预告的形状，与黑板预警共用同一组数。
export const threatShapes: Record<"thrust" | "sweep" | "shot", Sector> = {
  thrust: { near: 0.72, far: 3.15, halfAngle: 0.28 },
  sweep: { near: 0, far: 2.6, halfAngle: 1.65 },
  shot: { near: 3.5, far: 12, halfAngle: 0.12 },
};

export const threatDamage: Record<"thrust" | "sweep" | "shot", number> = {
  thrust: 52,
  sweep: 24,
  shot: 20,
};
export const guardSweepDamage = 48;

// #68：站桩直刺衰减。起手前 window 步的净位移不足 epsilon 米时，
// 这一刺按静止目标结算（52 → 31），让「站着连刺两下」不再能跳过读招与走位。
// 判定在起手步冻结（与 yaw、招式计时同一处），之后移动不改变这一刺的伤害。
export const stationaryThrust = { scale: 0.6, window: 8, epsilon: 0.02 } as const;

// 玩家直刺的多目标伤害递减（实测：三敌聚堆时一枪全中、两枪清场）。
// 前两目标满伤，第 3 起 0.4×：打破「两枪死三个」但不削弱单挑与双目标战斗，
// 也不破坏 origin 档一打四的走位平衡（该档输入依赖枪的多目标满伤）。
// 多目标命中事件数不变，只改 damage；只作用于玩家 thrust（枪），sweep/shot 不受影响。
export const MULTI_HIT_FALLOFF = [1, 1, 0.4] as const;

export const tuning = {
  playerSpeed: 0.075,
  enemySpeed: 0.05,
  dodgeSpeed: 0.2,
  dodgeTicks: 12,
  dodgeCooldown: 30,
  // #76：6 → 10 步。@30/s 是 0.33 秒，仍要预判，但不再是「按了也不生效」的 0.1 秒。
  parryWindow: 10,
  bufferTicks: 6,
  playerHp: 100,
  enemyHp: 100,
  enemyRecover: 16,
  parryFacing: 0.5,
} as const;
