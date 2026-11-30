// #50 / #68：显式难度档位层。
//
// #43 已裁定 EncounterSetup.seed 只作对局标识、不驱动模拟，所以难度不能拿 seed 当随机源，
// 得由调用方显式给档位。这里把档位做成一张可读的表：敌人决策按表取值，玩家侧只经
// rulesFor() 换成引擎的 CombatRules（玩家直刺伤害倍率 + 原地刺衰减倍率）。
//
// 档位与人数正交：这里只决定「同一场遭遇里多难打」，单挑 / 双敌 / 四敌由准备面板的挑战下拉选。
// standard 档是全 1 的恒等档，任何参数改动都必须先重录三条群战基线。

import { standardRules, type CombatRules } from "../engine/sim.ts";

export type DifficultyId = "intro" | "standard" | "guarded" | "origin";

export type DifficultyTier = Readonly<{
  id: DifficultyId;
  /** 面板上的显示名，与 id 分开：id 是回放/测试的稳定键，显示名可以改。 */
  name: string;
  /** 玩家直刺基础伤害倍率，1 = 兵器表原值（枪 52）。 */
  playerThrustScale: number;
  /** 原地直刺的伤害倍率，1 = 关闭衰减。 */
  stationaryThrustScale: number;
  /** 蓄势步数倍率，1 = 与当前 main 一致。 */
  windupScale: number;
  /** 锁向提前量（步），正数 = 更早固定瞄向，玩家更容易读出落点。 */
  lockLeadBonus: number;
  /** 站位偏好距离的加值（米），正数 = 拉得更开、贴身压迫更小。 */
  standOff: number;
  /** AI 自己的额外出手间隔（步）；引擎的 nextAttackAt 仍由 A 结算。 */
  cooldownBonus: number;
  /**
   * #83 群战战术开关：开启后 C 的决策层在多敌局引入佯攻/夹击/错峰连击。
   * 只在 origin 档开启——standard 是恒等档，开启即破坏四条无伤回放的逐 tick 零差值；
   * intro / guarded 的敌人侧与 standard 相同（#68 口径），同样关闭。
   */
  tactics: boolean;
  note: string;
}>;

export const difficultyTiers: Record<DifficultyId, DifficultyTier> = {
  intro: {
    id: "intro",
    name: "入门",
    playerThrustScale: 1,
    stationaryThrustScale: 1,
    windupScale: 1.25,
    lockLeadBonus: 4,
    standOff: 0.5,
    cooldownBonus: 18,
    tactics: false,
    note: "蓄势拉长四分之一、锁向提前 4 步、站位外推半米、出手间隔多 18 步；站着连刺不衰减。",
  },
  standard: {
    id: "standard",
    name: "简单",
    playerThrustScale: 1,
    stationaryThrustScale: 1,
    windupScale: 1,
    lockLeadBonus: 0,
    standOff: 0,
    cooldownBonus: 0,
    tactics: false,
    note: "恒等档：与 #28、#34、#42 的全部回放逐事件一致，动这一档的参数就要重录基线。",
  },
  guarded: {
    id: "guarded",
    name: "标准",
    playerThrustScale: 1,
    stationaryThrustScale: 0.6,
    windupScale: 1,
    lockLeadBonus: 0,
    standOff: 0,
    cooldownBonus: 0,
    tactics: false,
    note: "敌人侧与简单档相同，只把站桩直刺按 ×0.6 结算（52 → 31），堵住两刺速通。",
  },
  origin: {
    id: "origin",
    name: "难",
    playerThrustScale: 34 / 52,
    stationaryThrustScale: 1,
    windupScale: 1,
    lockLeadBonus: 0,
    standOff: 0,
    cooldownBonus: 0,
    tactics: true,
    note: "玩家直刺回到 #48 之前的 34，两刺打不死敌人；敌人节奏与简单档相同。",
  },
};

export function tierOf(id: DifficultyId | undefined): DifficultyTier {
  return difficultyTiers[id ?? "standard"];
}

export function difficultyList(): readonly DifficultyTier[] {
  return [
    difficultyTiers.intro,
    difficultyTiers.standard,
    difficultyTiers.guarded,
    difficultyTiers.origin,
  ];
}

/** 档位的玩家侧规则：只覆盖直刺倍率，其余沿用引擎默认常量。 */
export function rulesFor(id: DifficultyId): CombatRules {
  const tier = tierOf(id);
  return {
    ...standardRules,
    playerThrustScale: tier.playerThrustScale,
    stationaryThrustScale: tier.stationaryThrustScale,
  };
}
