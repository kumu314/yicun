// #50：显式难度参数层。
//
// #43 已裁定 EncounterSetup.seed 只作对局标识、不驱动模拟，所以难度不能拿 seed 当随机源，
// 得由调用方显式给档位。这里把档位做成一张可读的表，敌人决策按表取值；
// standard 档是全 1 的恒等档，任何参数改动都必须先重录三条群战基线。

export type DifficultyId = "standard" | "intro";

export type DifficultyTier = Readonly<{
  id: DifficultyId;
  name: string;
  /** 蓄势步数倍率，1 = 与当前 main 一致。 */
  windupScale: number;
  /** 锁向提前量（步），正数 = 更早固定瞄向，玩家更容易读出落点。 */
  lockLeadBonus: number;
  /** 站位偏好距离的加值（米），正数 = 拉得更开、贴身压迫更小。 */
  standOff: number;
  /** AI 自己的额外出手间隔（步）；引擎的 nextAttackAt 仍由 A 结算。 */
  cooldownBonus: number;
  note: string;
}>;

export const difficultyTiers: Record<DifficultyId, DifficultyTier> = {
  standard: {
    id: "standard",
    name: "标准",
    windupScale: 1,
    lockLeadBonus: 0,
    standOff: 0,
    cooldownBonus: 0,
    note: "恒等档：与 #28、#34、#42 的全部回放逐事件一致，动这一档的参数就要重录基线。",
  },
  intro: {
    id: "intro",
    name: "入门",
    windupScale: 1.25,
    lockLeadBonus: 4,
    standOff: 0.5,
    cooldownBonus: 18,
    note: "蓄势拉长四分之一、锁向提前 4 步、站位外推半米、出手间隔多 18 步；只改敌人决策，不碰玩家判定与引擎。",
  },
};

export function tierOf(id: DifficultyId | undefined): DifficultyTier {
  return difficultyTiers[id ?? "standard"];
}

export function difficultyList(): readonly DifficultyTier[] {
  return [difficultyTiers.standard, difficultyTiers.intro];
}
